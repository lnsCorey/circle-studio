import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
} from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { spawn } from 'child_process';
import { pathToFileURL } from 'url';
import { HubHandshakeClient } from './services/hubHandshakeClient';
import { ActivePersonaContext, PersonaManager } from './services/personaManager';
import { applyGuildPreset } from './services/guildPresetService';
import { isGuildPresetId } from '../src/shared/guildPresets';
import { buildEditContextMenu } from './editContextMenu';
import { isAllowedPreviewFrameUrl, LocalPreviewServer } from './services/localPreviewServer';
import { parseHubAuthUri, HubAuthChallengeRequest } from './services/webringHubService';
import { WebringMcpServer } from './mcp/mcpServer';
import { McpHttpServer } from './mcp/mcpHttpServer';
import { DEMO_PEER_FOLDER_NAME } from './db/legacyDemoContent';
import { checkExportFolder, ExportFolderRefusedError } from './services/siteGenerator';
import { spkiFingerprint, STORED_SECRET_PLACEHOLDER } from './db/database';
import { executeSandboxedTool, isValidToolCapability, ToolCapability } from './services/toolExecutor';
import {
  generateToolsmithScript,
  listLocalLlmModels,
  LocalLlmConfigStore,
  LocalLlmProvider,
  probeLocalLlmProviders,
  runLocalLlmAgentTurn,
} from './services/localLlmAgent';
import {
  pairMobileDevice,
  revokeMobileDevice,
  syncAllMobileBridges,
  syncMobileBridgeForHub,
} from './services/mobileBridgeService';
import { AtprotoBridge } from './services/atprotoBridge';
import {
  executePersonaCleanup,
  inspectPersonaCleanupTargets,
  PersonaCleanupOptions,
} from './services/personaCleanup';
import {
  ActivityPubBridge,
  buildActorId,
  buildCreateNoteActivity,
  buildDeleteNoteActivity,
  deriveHandleFromActorUrl,
  stripActivityPubHtml,
} from './services/activityPubBridge';
import { isRingMemberFlagged } from './services/ringService';
import {
  describePreset,
  jobNextRunAt,
  JobResult,
  PersonaSchedule,
  PublishDestination,
  ScheduledJobKind,
  Scheduler,
  SchedulerConfig,
} from './services/scheduler';
import { notifyWebringHubs, publishTo, runScheduledPublish, runSyncAll, summarizeSync } from './services/jobs';
import { AutoPublisher } from './services/autoPublisher';
import { parseProxyUrl, ProxyUnavailableError } from './security/proxyAgent';
import { onKeyVaultFallback } from './security/keyVault';
import { GitHubDeviceLogin } from './services/githubAuth';
import {
  checkLiveSite,
  configureGitHubSite,
  connectGitHub,
  dismissSetup,
  getSetupStatus,
  publishGitHubSite,
} from './services/setupService';
import { planWindowProxy, WindowProxyPlan } from './security/windowProxy';
import {
  cleanUpLibrary,
  deleteAlbumWithFiles,
  deletePhotoWithFiles,
  importPhotosIntoAlbum,
  MediaLibrary,
  replacePhotoImage,
  setProfileImageFromFile,
} from './services/mediaLibrary';
import {
  deleteCustomSiteTheme,
  listSiteThemes,
  parseThemePackage,
  saveCustomSiteTheme,
  serializeThemePackage,
} from './services/themeLibrary';
import {
  isSafeSandboxDir,
  markFirstLaunchWelcomeSeen,
  SANDBOX_DIR_PREFIX,
  shouldShowFirstLaunchWelcome,
  showFirstLaunchWelcome,
  showSplash,
} from './splash';
import { savePost, unsavePost } from './services/savedPosts';
import { DataManagementService } from './services/dataManagement';
import { MasBookmarkManager } from './services/masBookmarks';
import { installMacApplicationMenu } from './services/appMenu';

// Lets the Studio window show Media Library images: studio-media://local/<path> maps to the
// active persona's library file for media/<path>. Must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([
  { scheme: 'studio-media', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
import {
  CreatePersonaInput,
  CreateWorkspaceInput,
  ModerationAction,
  UpdateWorkspaceInput,
  parseFriendNoticeUri,
  parseRingRequestUri,
  parseWebringUri,
} from '../src/shared/schema';

let mainWindow: BrowserWindow | null = null;
let personaManager: PersonaManager;
let localPreviewServer: LocalPreviewServer;
let webringMcpServer: WebringMcpServer;
let mcpHttpServer: McpHttpServer;
let scheduler: Scheduler;
let autoPublisher: AutoPublisher;
let dataManagement: DataManagementService;
let masBookmarks: MasBookmarkManager | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let startupComplete = false;
let windowProxyPlan: WindowProxyPlan | null = null;
let mobileBridgePollTimer: ReturnType<typeof setInterval> | null = null;
let mobileBridgeStartupTimer: ReturnType<typeof setTimeout> | null = null;
let mobileBridgePollInFlight = false;
const MOBILE_BRIDGE_POLL_INTERVAL_MS = 5 * 60 * 1000;

function resolveMobileAutoPublishDestination(
  ctx: ActivePersonaContext,
  personaId: string
): 'local' | 'github' | 'remote' | 'relay' {
  const scheduledDest = scheduler?.getPersonaSchedule(personaId).publish.destination;
  if (scheduledDest === 'github' || scheduledDest === 'remote' || scheduledDest === 'relay') {
    return scheduledDest;
  }
  const ps = ctx.db.getProfile().publishSettings;
  const deployMethod = ps?.deployMethod || ps?.lastDeployedTarget?.method;
  if (deployMethod === 'github' || deployMethod === 'remote' || deployMethod === 'relay') {
    return deployMethod;
  }
  return 'local';
}

async function runMobileBridgePollForAllPersonas(): Promise<void> {
  if (mobileBridgePollInFlight || isQuitting || !personaManager || !scheduler) return;
  mobileBridgePollInFlight = true;
  try {
    for (const record of personaManager.listPersonaRecords()) {
      if (isQuitting) break;
      await personaManager.withPersonaContext(record.id, async (ctx) => {
        const hasActiveDevice = ctx.db.listPairedMobileDevices().some((d) => d.status === 'active');
        if (!hasActiveDevice) return;
        await scheduler.runExclusive(record.id, async () => {
          const summaries = await syncAllMobileBridges(ctx.db, {
            onFriendAdded: async (_friendId, siteUrl) => {
              await ctx.ringCrawler.crawlFriendSite(siteUrl).catch(() => {});
            },
            onAutoPublish: async () => {
              const dest = resolveMobileAutoPublishDestination(ctx, record.id);
              const res = await runScheduledPublish(ctx, dest, false, publishPaths());
              handleJobFinished(record.id, 'publish', res, 'Mobile auto-publish');
            },
          });
          const processed = summaries.reduce((acc, s) => acc + s.commandsProcessed, 0);
          if (processed > 0 && mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('studio:schedule-updated');
          }
        });
      }).catch(() => {
        // Non-fatal: hub or network may be temporarily offline
      });
    }
  } finally {
    mobileBridgePollInFlight = false;
  }
}

/** What the security banner shows for the active persona (studio:get-security-status). */
interface SecurityStatus {
  keyVaultAvailable: boolean;
  proxyUnavailable: boolean;
  /** How many agent changes wait for the user's review (0 when none). */
  agentChangesHeld: number;
}

function getSecurityStatus(): SecurityStatus {
  const db = personaManager.getActiveContext().db;
  return {
    keyVaultAvailable: db.isKeyVaultAvailable(),
    proxyUnavailable: Boolean(db.getProxySettings().unavailable),
    agentChangesHeld: db.getHeldAgentChanges().length,
  };
}

let lastSecurityStatus = '';

/** Tells the window when the security status changed (keychain, proxy, persona). */
function pushSecurityStatus(force = false): void {
  let status: SecurityStatus;
  try {
    status = getSecurityStatus();
  } catch {
    return;
  }
  const key = JSON.stringify(status);
  if (!force && key === lastSecurityStatus) return;
  lastSecurityStatus = key;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('studio:security-status-changed', status);
}

/**
 * Points the Studio window's network session at the active persona's proxy, so friends' images and
 * ring hubs loaded in the window take the same route as syncs. Cheap to call after anything that
 * might change the active persona or its proxy setting: it only reconfigures on a change.
 */
async function applyWindowProxy(): Promise<void> {
  // Anything that changes the route (persona, proxy) can change the security status too
  pushSecurityStatus();
  let plan: WindowProxyPlan;
  try {
    plan = planWindowProxy(personaManager.getActiveContext().db.getProxySettings());
  } catch (err) {
    // Saved settings are validated, so this shouldn't happen; keep the current route rather than
    // silently dropping a proxy the user turned on
    console.error('Could not apply the persona proxy to the Studio window:', err);
    return;
  }
  if (windowProxyPlan?.key === plan.key) {
    windowProxyPlan = plan;
    return;
  }
  windowProxyPlan = plan;
  await session.defaultSession.setProxy(plan.config);
  // Drop connections opened over the previous route so nothing keeps using it
  await session.defaultSession.closeAllConnections();
}

// An HTTP proxy that asks for a login gets the one saved in the persona's proxy URL
app.on('login', (event, _webContents, _details, authInfo, callback) => {
  const credentials = windowProxyPlan?.credentials;
  if (!authInfo.isProxy || !credentials) return;
  event.preventDefault();
  callback(credentials.username, credentials.password);
});

const publishPaths = () => ({ userDataDir: app.getPath('userData'), tempDir: app.getPath('temp') });
/** GitHub sign-in for the setup wizard and MCP agents (pending codes are kept in memory only) */
const githubDeviceLogin = new GitHubDeviceLogin();

/** Applies "start at login": launches hidden in the tray with --background. */
function applyLoginItem(config: SchedulerConfig) {
  if (process.platform === 'linux') return; // Not supported by Electron on Linux
  app.setLoginItemSettings({ openAtLogin: config.startAtLogin, args: ['--background'] });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(true);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function personaLabel(personaId: string): string {
  return personaManager.listPersonaRecords().find((p) => p.id === personaId)?.label || personaId;
}

/**
 * Hosts such as GitHub Pages take a few minutes to show a publish, so a Webring Hub ping that was
 * still waiting is retried a few times after it (the next Sync All also retries). Each try opens
 * its own persona context and is serialised with that persona's other jobs.
 */
const WEBRING_HUB_FOLLOW_UP_DELAYS_MS = [2, 6, 15].map((m) => m * 60 * 1000);
const webringHubFollowUps = new Map<string, NodeJS.Timeout[]>();

function scheduleWebringHubFollowUp(personaId: string): void {
  for (const timer of webringHubFollowUps.get(personaId) || []) clearTimeout(timer);
  const timers = WEBRING_HUB_FOLLOW_UP_DELAYS_MS.map((delay) => {
    const timer = setTimeout(() => {
      void scheduler
        .runExclusive(personaId, () =>
          personaManager.withPersonaContext(personaId, async (ctx) => {
            if (ctx.webringHubService.hasPendingPings()) await notifyWebringHubs(ctx);
          })
        )
        .catch(() => undefined);
    }, delay);
    timer.unref?.();
    return timer;
  });
  webringHubFollowUps.set(personaId, timers);
}

/** After a scheduled job or an auto-publish: hub follow-ups, failure notice, tray and UI refresh. */
/** The export folder picker: the only way to set the export folder. Checks it, then saves it. */
async function pickExportFolder(): Promise<string | null> {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose Export Folder for Static Profile Website',
    properties: ['openDirectory', 'createDirectory'],
    securityScopedBookmarks: true,
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  const chosen = res.filePaths[0];
  const ctx = personaManager.getActiveContext();
  const saved = ctx.db.getProfile().publishSettings.exportPath;
  if (!checkExportFolder(chosen, saved).ok) {
    await dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'Folder not used',
      message: new ExportFolderRefusedError().message,
    });
    return null;
  }
  masBookmarks?.record(chosen, res.bookmarks);
  ctx.db.updateProfile({ publishSettings: { ...ctx.db.getProfile().publishSettings, exportPath: chosen } });
  return chosen;
}

function handleJobFinished(personaId: string, job: ScheduledJobKind, result: JobResult, title: string): void {
  if (job === 'publish' && result.status === 'ok') scheduleWebringHubFollowUp(personaId);
  // Held for review isn't a failure: say why it didn't publish, once
  if (result.status === 'held' && Notification.isSupported()) {
    const note = new Notification({
      title: `${title} skipped — agent changes need review`,
      body: `${personaLabel(personaId)}: an agent's changes won't be published until you review them in Circle Studio.`,
    });
    note.on('click', () => showMainWindow());
    note.show();
  }
  const config = scheduler.loadConfig();
  if (result.status === 'failed' && config.notifyOnFailure && Notification.isSupported()) {
    new Notification({
      title: `${title} failed: ${personaLabel(personaId)}`,
      body: result.message.slice(0, 200),
    }).show();
  }
  refreshTrayMenu();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('studio:schedule-updated', { personaId, job, result });
  }
}

/**
 * A local change that friends should see: starts (or joins) the persona's pending auto-publish
 * when it's turned on. Never throws, so it can't fail the change itself.
 */
function noteLocalChange(personaId: string, reason: string, options?: { fromAgent?: boolean }): void {
  try {
    autoPublisher?.noteLocalChange(personaId, reason, options);
  } catch {
    // Auto-publish is a convenience; the change is saved either way
  }
  // An agent's change is held: the banner and the review panel show it
  if (options?.fromAgent) pushSecurityStatus(true);
}

/**
 * Before a publish the user started: while an agent's changes are held, it goes ahead only when
 * the user chose to include them (the app asks first), which releases the hold.
 */
function releaseHeldChangesFor(personaId: string, ctx: ActivePersonaContext, includeAgentChanges: boolean): void {
  const held = ctx.db.getHeldAgentChanges().length;
  if (!held) return;
  if (!includeAgentChanges) {
    throw new Error(`${held} agent change(s) are waiting for your review. Review them, or publish including them.`);
  }
  ctx.db.clearHeldAgentChanges();
  autoPublisher?.approveAgentChanges(personaId);
  pushSecurityStatus(true);
}

const noteActiveChange = (reason: string) => noteLocalChange(personaManager.getActivePersonaId(), reason);

/** Runs a pull (one friend, joined rings) in the background under the persona's lock, then refreshes the UI. */
function pullInBackground(personaId: string, fn: (ctx: ActivePersonaContext) => Promise<unknown>): void {
  void scheduler
    .runExclusive(personaId, () => personaManager.withPersonaContext(personaId, fn))
    .catch(() => undefined)
    .then(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('studio:schedule-updated');
    });
}

/** Every persona's schedule with its next run, for the UI, tray and MCP. */
function scheduleOverview() {
  const config = scheduler.loadConfig();
  const personas = personaManager.listPersonaRecords().map((record) => {
    const schedule: PersonaSchedule = scheduler.getPersonaSchedule(record.id);
    const next = (job: ScheduledJobKind) =>
      schedule[job].enabled && !config.paused ? jobNextRunAt(schedule[job]).toISOString() : null;
    return {
      personaId: record.id,
      label: record.label,
      schedule,
      autoPublishStatus: autoPublisher ? autoPublisher.status(record.id) : null,
      nextSyncAt: next('sync'),
      nextPublishAt: next('publish'),
      describe: {
        sync: describePreset(schedule.sync.preset),
        publish: describePreset(schedule.publish.preset),
      },
    };
  });
  return {
    app: {
      runInBackground: config.runInBackground,
      startAtLogin: config.startAtLogin,
      paused: config.paused,
      notifyOnFailure: config.notifyOnFailure,
    },
    personas,
    history: config.history.map((h) => ({ ...h, label: personaLabel(h.personaId) })),
    running: scheduler.isRunning(),
  };
}

function refreshTrayMenu() {
  if (!tray) return;
  const overview = scheduleOverview();
  const upcoming = overview.personas
    .flatMap((p) => [
      p.nextSyncAt ? { at: p.nextSyncAt, text: `${p.label}: sync` } : null,
      p.nextPublishAt ? { at: p.nextPublishAt, text: `${p.label}: publish` } : null,
    ])
    .filter((x): x is { at: string; text: string } => Boolean(x))
    .sort((a, b) => a.at.localeCompare(b.at))[0];
  const activeId = personaManager.getActivePersonaId();
  const nextLabel = overview.app.paused
    ? 'Schedules paused'
    : upcoming
      ? `Next: ${upcoming.text} at ${new Date(upcoming.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
      : 'No schedules set';
  tray.setToolTip(`Circle Studio — ${nextLabel}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Circle Studio', click: () => showMainWindow() },
      { type: 'separator' },
      { label: nextLabel, enabled: false },
      {
        label: `Sync now (${personaLabel(activeId)})`,
        click: () => void scheduler.runNow(activeId, 'sync'),
      },
      {
        label: `Publish now (${personaLabel(activeId)})`,
        click: () => void scheduler.runNow(activeId, 'publish'),
      },
      {
        label: overview.app.paused ? 'Resume schedules' : 'Pause schedules',
        click: () => {
          scheduler.setAppSettings({ paused: !overview.app.paused });
          void autoPublisher.refresh();
          refreshTrayMenu();
          mainWindow?.webContents.send('studio:schedule-updated');
          if (overview.app.paused) void scheduler.tick();
        },
      },
      { type: 'separator' },
      {
        label: 'Quit Circle Studio',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ])
  );
}

/** Branded images generated from images/logo-icon.png by scripts/generate-icons.py. */
const assetPath = (name: string) => path.join(__dirname, '../../electron/assets', name);

function createTray() {
  // macOS menu bars want a monochrome template; Windows and Linux trays show the colour logo
  const isMac = process.platform === 'darwin';
  const iconPath = assetPath(isMac ? 'trayTemplate.png' : 'trayIcon.png');
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  if (isMac) icon.setTemplateImage(true);
  tray = new Tray(icon);
  if (icon.isEmpty() && process.platform === 'darwin') tray.setTitle('◎');
  tray.on('click', () => {
    if (process.platform !== 'darwin') showMainWindow();
  });
  refreshTrayMenu();
}

async function initServices() {
  const userDataDir = app.getPath('userData');
  // Restore macOS App Sandbox security-scoped bookmarks before scheduled exports/backups start
  masBookmarks = new MasBookmarkManager(userDataDir, app);
  masBookmarks.restoreAll();
  // Seal each persona's Ed25519 private key and project-scoped MCP tokens with the OS keychain
  const osKeyCipher = {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plainText: string) => safeStorage.encryptString(plainText),
    decrypt: (cipherText: Buffer) => safeStorage.decryptString(cipherText),
  };
  personaManager = new PersonaManager(userDataDir, {
    keyCipher: osKeyCipher,
  });
  // A secret saved without the keychain (with consent) shows the security banner at once
  onKeyVaultFallback(() => pushSecurityStatus(true));
  localPreviewServer = new LocalPreviewServer();
  localPreviewServer.onIdleStop = () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('studio:preview-stopped');
  };
  webringMcpServer = new WebringMcpServer(
    personaManager,
    userDataDir,
    localPreviewServer,
    (entry) => {
      // An agent can switch persona or change the proxy
      void applyWindowProxy();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('studio:mcp-activity', entry);
      }
    }
  );
  scheduler = new Scheduler({
    configPath: path.join(userDataDir, 'scheduler.json'),
    listPersonaIds: () => personaManager.listPersonaRecords().map((p) => p.id),
    runner: {
      sync: (personaId) =>
        personaManager.withPersonaContext(personaId, async (ctx) => {
          try {
            const summary = summarizeSync(await runSyncAll(ctx));
            // Drain queued E2EE mobile commands & push fresh E2EE feed snapshot (non-fatal if hub offline)
            await syncAllMobileBridges(ctx.db, {
              onFriendAdded: async (_friendId, siteUrl) => {
                await ctx.ringCrawler.crawlFriendSite(siteUrl).catch(() => {});
              },
              onAutoPublish: async () => {
                const dest = resolveMobileAutoPublishDestination(ctx, personaId);
                const res = await runScheduledPublish(ctx, dest, false, publishPaths());
                handleJobFinished(personaId, 'publish', res, 'Mobile auto-publish');
              },
            }).catch(() => {});
            return summary;
          } catch (err) {
            // Reported once by the scheduler; the banner explains it
            if (err instanceof ProxyUnavailableError) pushSecurityStatus(true);
            throw err;
          }
        }),
      publish: (personaId, destination, syncFirst) =>
        personaManager.withPersonaContext(personaId, (ctx) =>
          runScheduledPublish(ctx, destination, syncFirst, publishPaths())
        ),
    },
    onJobFinished: (personaId, job, result) => handleJobFinished(personaId, job, result, `Scheduled ${job}`),
  });
  applyLoginItem(scheduler.loadConfig());

  dataManagement = new DataManagementService(personaManager, (result) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('studio:data-backup-completed', result);
    }
  });

  autoPublisher = new AutoPublisher({
    scheduler,
    listPersonaIds: () => personaManager.listPersonaRecords().map((p) => p.id),
    publish: (personaId, destination) =>
      personaManager.withPersonaContext(personaId, (ctx) =>
        runScheduledPublish(ctx, destination, true, publishPaths())
      ),
    hasUnpublishedChanges: (personaId) =>
      personaManager.withPersonaContext(personaId, async (ctx) => {
        // Only personas that have published before: a first publish is the user's call
        const published = ctx.db.getProfile().publishSettings.lastPublishedFingerprint;
        return Boolean(published) && ctx.siteGenerator.contentFingerprint() !== published;
      }),
    onStatusChange: () => {
      refreshTrayMenu();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('studio:schedule-updated');
    },
    // The stored hold (survives a restart) and releasing it
    loadAgentHold: (personaId) =>
      personaManager.withPersonaContext(personaId, async (ctx) => ctx.db.getHeldAgentChanges().length),
    clearAgentHold: (personaId) =>
      personaManager.withPersonaContext(personaId, async (ctx) => ctx.db.clearHeldAgentChanges()),
    // Tell the user when a countdown starts, while there's still time to cancel it
    onArmed: (personaId, seconds) => {
      if ((!mainWindow || !mainWindow.isVisible() || !mainWindow.isFocused()) && Notification.isSupported()) {
        const note = new Notification({
          title: `Auto-publishing ${personaLabel(personaId)}`,
          body: `Your site will publish in ${seconds}s. Click to review or cancel.`,
        });
        note.on('click', () => {
          showMainWindow();
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('studio:show-auto-publish');
        });
        note.show();
      }
    },
    onFinished: (personaId, result) => handleJobFinished(personaId, 'publish', result, 'Auto-publish'),
  });

  // Older versions generated a fictional demo friend's site here; it's no longer used
  fs.rmSync(path.join(userDataDir, DEMO_PEER_FOLDER_NAME), { recursive: true, force: true });
  webringMcpServer.attachScheduler(scheduler);
  webringMcpServer.attachAppServices({
    publishPaths,
    deviceLogin: githubDeviceLogin,
    openExternal: (url) => {
      if (/^https:\/\/github\.com\//i.test(url)) void shell.openExternal(url);
    },
    onPublished: scheduleWebringHubFollowUp,
    onLocalChange: noteLocalChange,
    onAutoPublishSettingsChanged: (personaId) => void autoPublisher.refresh([personaId]),
    // An agent's request is waiting: the window shows the approval modal; if it isn't focused,
    // a notification brings it forward
    onApprovalRequested: (approval) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('studio:mcp-approval-requested', approval);
      if ((!mainWindow || !mainWindow.isFocused()) && Notification.isSupported()) {
        const note = new Notification({ title: 'Agent request needs approval', body: approval.summary });
        note.on('click', () => showMainWindow());
        note.show();
      }
    },
  });

  mcpHttpServer = new McpHttpServer(webringMcpServer, {
    settingsPath: path.join(userDataDir, 'mcp-http.json'),
    keyCipher: osKeyCipher,
  });
  await mcpHttpServer.start(0);
}

/**
 * Studio window's CSP as a header: index.html's policy (relaxed for Vite in development), with
 * frames limited to the preview server's own origin.
 */
function studioWindowCsp(options: { dev: boolean }): string {
  const port = localPreviewServer?.port;
  const frameSrc = port ? `http://127.0.0.1:${port}` : "'none'";
  const script = options.dev ? "'self' 'unsafe-inline' http://localhost:*" : "'self'";
  const connect = options.dev ? "'self' ws://localhost:* http://localhost:*" : "'self'";
  return (
    `default-src 'self'; script-src ${script}; style-src 'self' 'unsafe-inline'; ` +
    "img-src 'self' data: https: studio-media:; media-src 'self' studio-media:; font-src 'self' data:; " +
    `connect-src ${connect}; frame-src ${frameSrc}; object-src 'none'; base-uri 'none'; form-action 'none'`
  );
}

function createWindow(show = true) {
  mainWindow = new BrowserWindow({
    show,
    // Window and taskbar icon on Windows and Linux (macOS uses the app/dock icon)
    icon: assetPath('app-icon.png'),
    width: 1380,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'Circle Studio — Decentralized Profile & Circle Manager',
    backgroundColor: '#090d16',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Deny all browser permission requests (camera, mic, geolocation, notifications, etc.)
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

  // Subframes (the site preview) may only show the preview server's own origin: not another
  // loopback port, a data: URL or the web
  mainWindow.webContents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame) return; // the window itself is handled by will-navigate
    if (!isAllowedPreviewFrameUrl(event.url || '', localPreviewServer.port)) event.preventDefault();
  });

  // Links inside Studio (Markdown previews, posts) never open in an Electron window, which would
  // get Studio's preload API: web links go to the default browser, anything else is ignored
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const appUrl = mainWindow?.webContents.getURL() || '';
    const sameDocument = url.split('#')[0] === appUrl.split('#')[0];
    if (sameDocument) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url) && !url.startsWith(process.env.VITE_DEV_SERVER_URL || '\u0000')) void shell.openExternal(url);
  });

  // Right-click menu: Cut/Copy/Paste and spelling in text fields, Copy for selected text, and
  // Copy Link / Open in Browser for web links
  mainWindow.webContents.on('context-menu', (_event, params) => {
    const contents = mainWindow?.webContents;
    if (!contents) return;
    const template = buildEditContextMenu(params, {
      replaceMisspelling: (word) => contents.replaceMisspelling(word),
      addToDictionary: (word) => contents.session.addWordToSpellCheckerDictionary(word),
      copyText: (text) => clipboard.writeText(text),
      openExternal: (url) => void shell.openExternal(url),
    });
    if (template.length) Menu.buildFromTemplate(template).popup({ window: mainWindow ?? undefined });
  });

  // In background mode, closing the window hides it so schedules keep running in the tray
  mainWindow.on('close', (event) => {
    if (!isQuitting && scheduler?.loadConfig().runInBackground) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl && !app.isPackaged) {
    // Development only: the window's own pages also get the CSP as a header. It's the relaxed
    // dev policy (Vite needs inline scripts and a websocket); packaged builds load index.html from
    // disk, where its strict meta CSP applies.
    const origin = new URL(devServerUrl).origin;
    session.defaultSession.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [studioWindowCsp({ dev: true })],
        },
      });
    });
    mainWindow.loadURL(devServerUrl);
  } else {
    // The meta CSP in index.html allows any loopback port for frames (it can't know the port);
    // this header narrows it to the preview server's origin
    session.defaultSession.webRequest.onHeadersReceived({ urls: ['file:///*'] }, (details, callback) => {
      if (details.resourceType !== 'mainFrame') return callback({});
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [studioWindowCsp({ dev: false })],
        },
      });
    });
    const indexHtmlPath = path.join(__dirname, '../../dist/index.html');
    mainWindow.loadFile(indexHtmlPath);
  }
}

function isStudioDeepLink(arg: string): boolean {
  return arg.startsWith('circle://') || arg.startsWith('webring://');
}

function stripDeepLinkScheme(arg: string): string {
  if (arg.startsWith('circle://')) return arg.slice('circle://'.length);
  if (arg.startsWith('webring://')) return arg.slice('webring://'.length);
  return '';
}

function handleDeepLinkUrl(rawUri: string) {
  const afterScheme = stripDeepLinkScheme(rawUri);
  // Hub DID sign-in requests only open the approval modal; Studio never auto-signs
  if (afterScheme.startsWith('hub-auth')) {
    const authReq = parseHubAuthUri(rawUri);
    if (authReq && mainWindow) {
      mainWindow.webContents.send('webring:hub-auth', authReq);
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    return;
  }
  // Ring requests only open the review screen; nothing is approved without the maintainer
  if (afterScheme.startsWith('ring-request') && parseRingRequestUri(rawUri) && mainWindow) {
    mainWindow.webContents.send('webring:ring-request', rawUri);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return;
  }
  // Friend notices only open the review; nothing is added until the user clicks
  if (afterScheme.startsWith('friend-notice') && parseFriendNoticeUri(rawUri) && mainWindow) {
    mainWindow.webContents.send('webring:friend-notice', rawUri);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return;
  }
  const parsed = parseWebringUri(rawUri);
  if (parsed && mainWindow) {
    mainWindow.webContents.send('webring:deep-link', parsed);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
}

const isFreshSandbox = process.argv.includes('--fresh-sandbox');
let cleanSandboxOnQuit = false;

// Register custom protocols `circle://` and legacy `webring://` (skipped in fresh sandbox instances so we never hijack the real install)
if (!isFreshSandbox) {
  for (const scheme of ['circle', 'webring']) {
    if (process.defaultApp) {
      if (process.argv.length >= 2) {
        app.setAsDefaultProtocolClient(scheme, process.execPath, [path.resolve(process.argv[1])]);
      }
    } else {
      app.setAsDefaultProtocolClient(scheme);
    }
  }
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const uriArg = commandLine.find((arg) => isStudioDeepLink(arg));
    if (uriArg) {
      handleDeepLinkUrl(uriArg);
    }
    showMainWindow();
  });

  app.whenReady().then(async () => {
    // Launched at login: start quietly in the tray
    const startHidden =
      process.argv.includes('--background') ||
      (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin);
    const launchedByLink = process.argv.some((arg) => isStudioDeepLink(arg));
    const skipSplash = startHidden || launchedByLink || process.argv.includes('--no-splash');
    const userDataDir = app.getPath('userData');
    const showWelcome =
      !skipSplash &&
      shouldShowFirstLaunchWelcome(userDataDir, { force: process.argv.includes('--show-welcome') });

    let splashDone: Promise<void> | null = null;
    if (showWelcome) {
      // On a brand-new install, play the splash and then fade into the first-launch welcome card
      // BEFORE initServices() touches the OS keychain, so the user understands the Keychain prompt.
      await showSplash(assetPath('splash.html'));
      await showFirstLaunchWelcome(assetPath('first-launch-welcome.html'));
      markFirstLaunchWelcomeSeen(userDataDir);
      await initServices();
      await applyWindowProxy();
      registerIpcHandlers();
    } else {
      // Opening the personas reads their keys from the OS keychain, which can block on a macOS
      // Keychain prompt, so this comes before the splash on subsequent launches.
      await initServices();
      await applyWindowProxy();
      registerIpcHandlers();
      // The splash plays while the main window loads; skipped in the background, for a webring://
      // link launch, or with --no-splash
      splashDone = skipSplash ? null : showSplash(assetPath('splash.html'));
    }
    protocol.handle('studio-media', (request) => {
      // Studio uses:
      // - studio-media://local/<path> for the active persona's Media Library (preview's <base> gives /media/<path>)
      // - studio-media://persona/<personaId>/<path> for a specific persona's Media Library (e.g. Persona Switcher)
      const parsed = new URL(request.url);
      const rawPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
      let file: string | null = null;
      if (parsed.hostname === 'persona') {
        const slashIdx = rawPath.indexOf('/');
        if (slashIdx > 0) {
          const personaId = rawPath.slice(0, slashIdx);
          const relative = rawPath.slice(slashIdx + 1).replace(/^media\//, '');
          const rec = personaManager.listPersonaRecords().find((p) => p.id === personaId);
          if (rec) {
            const lib = new MediaLibrary(path.join(personaManager.getUserDataDir(), rec.mediaDirName));
            file = lib.resolveLocalUrl(`media/${relative}`);
          }
        }
      } else {
        const relative = rawPath.replace(/^media\//, '');
        file = personaManager.getActiveContext().mediaLibrary.resolveLocalUrl(`media/${relative}`);
      }
      if (!file || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    // Packaged builds get their icon from build/icon.*; when running from source, show the logo
    // in the dock and About panel instead of Electron's default
    if (process.platform === 'darwin' && !app.isPackaged && fs.existsSync(assetPath('dock-icon.png'))) {
      app.dock?.setIcon(nativeImage.createFromPath(assetPath('dock-icon.png')));
    }
    app.setAboutPanelOptions({
      applicationName: 'Circle Studio',
      copyright: 'Copyright © 2026 Corey Lines',
      iconPath: assetPath('app-icon.png'),
    });
    installMacApplicationMenu();
    // The window's CSP names the preview's origin, so pick its port first
    await localPreviewServer.reservePort().catch(() => 0);
    createWindow(!startHidden && !splashDone);
    if (splashDone) {
      // Show the main window in the splash's place once it has played (unless the tray or a
      // second launch already showed it)
      void splashDone.then(() => {
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) showMainWindow();
      });
    }
    createTray();
    scheduler.start();
    dataManagement.startScheduler();
    // Dedicated 5-minute Mobile Bridge poller (runs even when general Scheduled Sync is off)
    mobileBridgeStartupTimer = setTimeout(() => {
      mobileBridgeStartupTimer = null;
      void runMobileBridgePollForAllPersonas();
    }, 15_000);
    mobileBridgePollTimer = setInterval(() => {
      void runMobileBridgePollForAllPersonas();
    }, MOBILE_BRIDGE_POLL_INTERVAL_MS);
    // Changes left unpublished when the app last quit get their auto-publish back
    void autoPublisher.refresh();
    // Catch up after sleep; the 60-second tick handles everything else
    powerMonitor.on('resume', () => {
      void scheduler.tick();
      void dataManagement.tick();
      void runMobileBridgePollForAllPersonas();
    });
    powerMonitor.on('unlock-screen', () => {
      void scheduler.tick();
      void dataManagement.tick();
      void runMobileBridgePollForAllPersonas();
    });
    startupComplete = true;

    // Check if launched with a circle:// or webring:// URI
    const startupUri = process.argv.find((arg) => isStudioDeepLink(arg));
    if (startupUri) {
      setTimeout(() => handleDeepLinkUrl(startupUri), 1000);
    }
  });
}

app.on('open-url', (event, url) => {
  event.preventDefault();
  handleDeepLinkUrl(url);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !scheduler?.loadConfig().runInBackground) {
    app.quit();
  }
});

// macOS also fires 'activate' on launch; only honour dock clicks once startup is done
app.on('activate', () => {
  if (startupComplete) showMainWindow();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (mobileBridgeStartupTimer) {
    clearTimeout(mobileBridgeStartupTimer);
    mobileBridgeStartupTimer = null;
  }
  if (mobileBridgePollTimer) {
    clearInterval(mobileBridgePollTimer);
    mobileBridgePollTimer = null;
  }
  scheduler?.stop();
  dataManagement?.stopScheduler();
  autoPublisher?.dispose();
  void localPreviewServer?.stop();
  masBookmarks?.stopAll();
});

function registerIpcHandlers() {
  // The preview panel closed: nothing needs the loopback server until the next preview
  ipcMain.handle('studio:preview-closed', async () => {
    await localPreviewServer.stop();
    return { ok: true };
  });
  ipcMain.handle('studio:get-bundle', async () => {
    const ctx = personaManager.getActiveContext();
    const bundle = ctx.db.buildSignedSiteBundle();
    const publishedBundle = ctx.db.buildSignedSiteBundle({ publish: true });
    const personaList = personaManager.listPersonas();
    const workspaceList = personaManager.listWorkspaces();
    const profileWithSettings = ctx.db.getProfile();
    const curatedFeed = ctx.db.getCuratedNetworkFeed();
    return {
      activeWorkspaceId: workspaceList.activeWorkspaceId,
      activeWorkspaceHasPersonas: workspaceList.activeWorkspaceHasPersonas,
      workspaces: workspaceList.workspaces,
      activePersonaId: personaList.activePersonaId,
      personas: personaList.personas,
      bundle,
      allItems: ctx.db.getItems(),
      allFriends: ctx.db.getFriends(),
      allEndorsements: ctx.db.getEndorsements(),
      profileWithSettings,
      networkFeed: curatedFeed.entries,
      joinedRings: ctx.db.getJoinedRings(),
      hostedRings: ctx.db.getHostedRings().map((ring) => ({
        ...ring,
        members: ring.members.map((m) => ({ ...m, flagged: isRingMemberFlagged(m) })),
      })),
      feedExclusions: curatedFeed.excluded,
      moderation: ctx.db.getModeration(),
      changesSinceLastPublish: ctx.db.countChangesSince(
        profileWithSettings.publishSettings.lastPublishedAt
      ),
      publishedUpToDate:
        Boolean(profileWithSettings.publishSettings.lastPublishedFingerprint) &&
        ctx.siteGenerator.contentFingerprint(publishedBundle) ===
          profileWithSettings.publishSettings.lastPublishedFingerprint,
      // The preview shows the published page: recent items, with older ones under "Older posts"
      // Served from the loopback preview server: the window's CSP (script-src 'self') would block
      // the page's own scripts in a srcdoc frame, which inherits it
      previewUrl: await localPreviewServer.serveLivePreview(
        ctx.siteGenerator.buildStandaloneProfileHtml(publishedBundle, { preview: true })
      ),
      savedPosts: ctx.db.getSavedPosts(),
      viewedFeedUrls: ctx.db.getViewedFeedUrls(),
      feedRetentionDays: ctx.db.getFeedRetentionDays(),
      friendNotices: ctx.db.getFriendNotices(),
      friendSyncNotices: ctx.db.getFriendSyncNotices(),
      // One-time messages left by database upgrades; reading them removes them
      upgradeNotices: ctx.db.takeUpgradeNotices(),
      // This persona's own key fingerprint, for friends to compare when their Studio says it changed
      ownKeyFingerprint: spkiFingerprint(ctx.db.getKeys().publicKeyPem),
      mutualFriendUrls: ctx.db.getMutualFriendUrls(),
      proxySettings: ctx.db.getProxySettings(),
      keyRotations: ctx.db.getKeyRotations(),
      sandboxInfo: {
        active: isFreshSandbox,
        sandboxDir: isFreshSandbox ? app.getPath('userData') : '',
      },
    };
  });

  // Developer Tools: launch an isolated fresh-DB sandbox instance without touching real user data
  ipcMain.handle('studio:launch-fresh-sandbox', (_e, options?: { includeWelcome?: boolean }) => {
    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), SANDBOX_DIR_PREFIX));
    const args: string[] = [];
    if (!app.isPackaged) {
      args.push(app.getAppPath());
    }
    args.push(`--user-data-dir=${sandboxDir}`, '--fresh-sandbox');
    if (options?.includeWelcome === false) {
      args.push('--no-splash');
    }
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return { ok: true, sandboxDir };
  });

  ipcMain.handle('studio:preview-first-launch-welcome', async () => {
    await showFirstLaunchWelcome(assetPath('first-launch-welcome.html'));
    return { ok: true };
  });

  // Unified Site Theme Library (shared across all personas in userData/saved-themes.json)
  ipcMain.handle('studio:list-site-themes', () => {
    return listSiteThemes(app.getPath('userData'));
  });

  ipcMain.handle(
    'studio:save-site-theme',
    (
      _e,
      input: {
        id?: string;
        name: string;
        description?: string;
        author?: string;
        appearance: Record<string, unknown>;
      }
    ) => {
      const saved = saveCustomSiteTheme(app.getPath('userData'), input);
      return { ok: true, saved, ...listSiteThemes(app.getPath('userData')) };
    }
  );

  ipcMain.handle('studio:delete-site-theme', (_e, themeId: string) => {
    const deleted = deleteCustomSiteTheme(app.getPath('userData'), String(themeId || ''));
    return { ok: deleted, ...listSiteThemes(app.getPath('userData')) };
  });

  ipcMain.handle(
    'studio:export-site-theme',
    async (
      _e,
      input: {
        name: string;
        description?: string;
        author?: string;
        appearance: Record<string, unknown>;
      }
    ) => {
      const slug =
        (input.name || 'webring-theme')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'webring-theme';
      const defaultPath = path.join(app.getPath('documents'), `${slug}.webring-theme.json`);
      const dialogOpts = {
        title: 'Export Webring Site Theme',
        defaultPath,
        filters: [{ name: 'Webring Theme (*.webring-theme.json)', extensions: ['json'] }],
      };
      const picked = mainWindow
        ? await dialog.showSaveDialog(mainWindow, dialogOpts)
        : await dialog.showSaveDialog(dialogOpts);
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
      const outPath = picked.filePath.endsWith('.json')
        ? picked.filePath
        : `${picked.filePath}.webring-theme.json`;
      const jsonText = serializeThemePackage(input);
      fs.writeFileSync(outPath, jsonText, 'utf8');
      return { ok: true, filePath: outPath };
    }
  );

  ipcMain.handle('studio:import-site-theme', async (_e, options?: { saveToLibrary?: boolean }) => {
    const dialogOpts = {
      title: 'Import Webring Site Theme',
      properties: ['openFile' as const],
      filters: [{ name: 'Webring Theme (*.webring-theme.json)', extensions: ['json'] }],
    };
    const picked = mainWindow
      ? await dialog.showOpenDialog(mainWindow, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (picked.canceled || !picked.filePaths?.length) return { ok: false, canceled: true };
    const raw = fs.readFileSync(picked.filePaths[0], 'utf8');
    const parsed = parseThemePackage(raw);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    let saved = null;
    if (options?.saveToLibrary !== false) {
      saved = saveCustomSiteTheme(app.getPath('userData'), {
        name: parsed.theme.name,
        description: parsed.theme.description,
        author: parsed.theme.author,
        appearance: parsed.theme.appearance,
      });
    }
    return {
      ok: true,
      theme: parsed.theme,
      saved,
      ...listSiteThemes(app.getPath('userData')),
    };
  });

  ipcMain.handle('studio:quit-and-clean-sandbox', () => {
    const currentDir = app.getPath('userData');
    if (!isFreshSandbox || !isSafeSandboxDir(currentDir)) {
      return { ok: false, error: 'Not running in a temporary sandbox instance.' };
    }
    cleanSandboxOnQuit = true;
    app.once('will-quit', () => {
      if (!cleanSandboxOnQuit) return;
      try {
        personaManager?.getActiveContext().db.close();
      } catch {
        // ignore close errors
      }
      try {
        if (isSafeSandboxDir(currentDir)) {
          fs.rmSync(currentDir, { recursive: true, force: true });
        }
      } catch {
        // best-effort cleanup on Windows if a file handle is still releasing
      }
    });
    app.quit();
    return { ok: true };
  });

  // Saved posts, viewed feed items, and the feed window (all local only)
  ipcMain.handle('studio:save-post', async (_e, canonicalUrl: string) => {
    const ctx = personaManager.getActiveContext();
    return savePost(ctx.db, ctx.mediaLibrary, String(canonicalUrl));
  });
  ipcMain.handle('studio:set-feed-item-viewed', (_e, canonicalUrl: string, viewed: boolean) => {
    const ctx = personaManager.getActiveContext();
    return ctx.db.setFeedItemViewed(String(canonicalUrl || ''), Boolean(viewed));
  });
  ipcMain.handle('studio:get-feed-album-photos', (_e, albumUrl: string) => {
    const ctx = personaManager.getActiveContext();
    return ctx.db.getFeedAlbumPhotos(String(albumUrl));
  });
  ipcMain.handle('studio:mark-feed-album-seen', (_e, albumUrl: string) => {
    const ctx = personaManager.getActiveContext();
    ctx.db.markFeedAlbumSeen(String(albumUrl));
    return { ok: true };
  });
  ipcMain.handle('studio:unsave-post', (_e, savedId: string) => {
    const ctx = personaManager.getActiveContext();
    unsavePost(ctx.db, ctx.mediaLibrary, String(savedId));
    return { ok: true };
  });
  ipcMain.handle('studio:saved-note', (_e, savedId: string, note: string) => {
    personaManager.getActiveContext().db.updateSavedNote(String(savedId), String(note || ''));
    return { ok: true };
  });
  ipcMain.handle('studio:set-feed-retention', (_e, days: number) => {
    return personaManager.getActiveContext().db.setFeedRetentionDays(Number(days));
  });

  ipcMain.handle('studio:list-workspaces', () => {
    return personaManager.listWorkspaces();
  });

  ipcMain.handle('studio:create-workspace', async (_e, input: CreateWorkspaceInput) => {
    const result = personaManager.createWorkspace(input);
    await applyWindowProxy();
    return result;
  });

  ipcMain.handle('studio:update-workspace', async (_e, workspaceId: string, patch: UpdateWorkspaceInput) => {
    const result = personaManager.updateWorkspace(String(workspaceId || ''), patch || {});
    await applyWindowProxy();
    return result;
  });

  ipcMain.handle('studio:switch-workspace', async (_e, workspaceId: string | null) => {
    const result = personaManager.switchWorkspace(workspaceId ? String(workspaceId) : null);
    await applyWindowProxy();
    return result;
  });

  ipcMain.handle('studio:set-persona-workspaces', async (_e, personaId: string, workspaceIds: string[]) => {
    const result = personaManager.setPersonaWorkspaces(
      String(personaId || ''),
      Array.isArray(workspaceIds) ? workspaceIds.map(String) : []
    );
    await applyWindowProxy();
    return result;
  });

  ipcMain.handle(
    'studio:delete-workspace',
    async (_e, workspaceId: string, options?: { deleteExclusivePersonas?: boolean }) => {
      const wid = String(workspaceId || '');
      const result = personaManager.deleteWorkspace(wid, options || {});
      mcpHttpServer?.revokeTokensForWorkspace(wid);
      await applyWindowProxy();
      return result;
    }
  );

  ipcMain.handle('studio:list-personas', () => {
    return personaManager.listPersonas();
  });

  ipcMain.handle('studio:create-persona', async (_e, input: CreatePersonaInput) => {
    const result = personaManager.createPersona(input);
    await applyWindowProxy();
    return result;
  });

  ipcMain.handle('studio:switch-persona', async (_e, personaId: string) => {
    const result = personaManager.switchPersona(personaId);
    await applyWindowProxy();
    return result;
  });

  ipcMain.handle('studio:update-persona-label', (_e, personaId: string, label: string) => {
    return personaManager.updatePersonaLabel(personaId, label);
  });

  ipcMain.handle('studio:get-persona-delete-plan', async (_e, personaId: string) => {
    return personaManager.withPersonaContext(String(personaId || ''), async (ctx) => {
      return inspectPersonaCleanupTargets(ctx);
    });
  });

  ipcMain.handle(
    'studio:delete-persona',
    async (_e, personaId: string, optionsOrBool?: PersonaCleanupOptions | boolean) => {
      const id = String(personaId || '');
      const opts: PersonaCleanupOptions =
        optionsOrBool && typeof optionsOrBool === 'object'
          ? optionsOrBool
          : { deleteLocalPersona: id !== 'default' };

      const shouldRunCleanup = Boolean(
        opts.deleteRelay ||
          opts.deleteGitHub ||
          opts.deleteRemoteHost ||
          opts.deleteLocalFolder ||
          opts.unlistHubs ||
          opts.unregisterApMailbox
      );

      let cleanupResults: Array<{ target: string; ok: boolean; message: string }> = [];
      let allSucceeded = true;

      if (shouldRunCleanup) {
        const res = await personaManager.withPersonaContext(id, async (ctx) =>
          executePersonaCleanup(ctx, apBridge, opts)
        );
        cleanupResults = res.results;
        allSucceeded = res.allSucceeded;
      }

      const wantDeleteLocal = opts.deleteLocalPersona !== false && id !== 'default';
      const abortOnError = opts.abortLocalDeleteOnRemoteError !== false;

      if (wantDeleteLocal && (allSucceeded || !abortOnError)) {
        const deleted = personaManager.deletePersona(id);
        await applyWindowProxy();
        return {
          ok: allSucceeded,
          localDeleted: true,
          results: cleanupResults,
          ...deleted,
        };
      }

      const listed = personaManager.listPersonas();
      return {
        ok: allSucceeded,
        localDeleted: false,
        results: cleanupResults,
        ...listed,
      };
    }
  );

  // allowPlaintext: the user agreed to store a new password or token unencrypted (no keychain)
  ipcMain.handle('studio:update-profile', (_e, updates, options?: { allowPlaintext?: boolean }) => {
    const ctx = personaManager.getActiveContext();
    // The export folder is set only through the folder picker (studio:choose-export-folder)
    if (updates?.publishSettings && typeof updates.publishSettings === 'object') {
      updates = { ...updates, publishSettings: { ...updates.publishSettings } };
      delete updates.publishSettings.exportPath;
      // The SFTP key file is chosen only through studio:pick-sftp-key
      delete updates.publishSettings.sftpPrivateKeyPath;
    }
    const profile = ctx.db.updateProfile(updates, { allowPlaintext: options?.allowPlaintext === true });
    // A replaced profile photo or banner that was uploaded to the library is deleted here
    if (
      updates &&
      typeof updates === 'object' &&
      ('avatarUrl' in updates || 'bannerUrl' in updates || 'mobileBannerUrl' in updates)
    ) {
      cleanUpLibrary(ctx.db, ctx.mediaLibrary);
    }
    if (
      updates &&
      typeof updates === 'object' &&
      Object.keys(updates).some((k) => k !== 'publishSettings')
    ) {
      noteActiveChange('profile');
    }
    return profile;
  });

  // Upload a local image as the profile photo or banner (picked here, or dropped in Studio)
  ipcMain.handle('studio:profile-set-image', async (_e, kind: 'avatar' | 'banner' | 'mobileBanner', filePath?: string) => {
    if (kind !== 'avatar' && kind !== 'banner' && kind !== 'mobileBanner') throw new Error('Unknown profile image.');
    let file = filePath;
    if (!file) {
      if (!mainWindow) return null;
      const result = await dialog.showOpenDialog(mainWindow, {
        title: kind === 'avatar' ? 'Choose Profile Photo' : 'Choose Banner Image',
        properties: ['openFile'],
        filters: [{ name: 'Images (JPEG, PNG)', extensions: ['jpg', 'jpeg', 'png'] }],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      file = result.filePaths[0];
    }
    const ctx = personaManager.getActiveContext();
    const url = await setProfileImageFromFile(ctx.db, ctx.mediaLibrary, kind, file);
    noteActiveChange('profile');
    return { url };
  });

  ipcMain.handle('studio:create-album', (_e, input) => {
    return personaManager.getActiveContext().db.createAlbum(input);
  });

  ipcMain.handle('studio:delete-album', (_e, albumId: string) => {
    const ctx = personaManager.getActiveContext();
    deleteAlbumWithFiles(ctx.db, ctx.mediaLibrary, albumId);
    noteActiveChange('album');
    return { ok: true };
  });

  ipcMain.handle('studio:add-photo', (_e, input) => {
    const photo = personaManager.getActiveContext().db.addPhotoToAlbum(input);
    noteActiveChange('photo');
    return photo;
  });

  ipcMain.handle('studio:delete-photo', (_e, photoId: string) => {
    const ctx = personaManager.getActiveContext();
    deletePhotoWithFiles(ctx.db, ctx.mediaLibrary, photoId);
    noteActiveChange('photo');
    return { ok: true };
  });

  const photoFilters = [{ name: 'Photos (JPEG, PNG)', extensions: ['jpg', 'jpeg', 'png'] }];

  ipcMain.handle('studio:media-import-photos', async (_e, albumId: string, filePaths?: string[]) => {
    let files = filePaths;
    if (!files) {
      if (!mainWindow) return { added: [], failed: [] };
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Add Photos to Album',
        properties: ['openFile', 'multiSelections'],
        filters: photoFilters,
      });
      if (result.canceled) return { added: [], failed: [] };
      files = result.filePaths;
    }
    const ctx = personaManager.getActiveContext();
    const imported = await importPhotosIntoAlbum(ctx.db, ctx.mediaLibrary, albumId, files);
    if (imported.added.length > 0) noteActiveChange('photos');
    return imported;
  });

  // A single image for a wall post: same optimizing, metadata-stripping pipeline as album photos
  ipcMain.handle('studio:media-import-image', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Attach Image',
      properties: ['openFile'],
      filters: photoFilters,
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const media = await personaManager.getActiveContext().mediaLibrary.importPhoto(result.filePaths[0], 'wall-posts');
    return { url: media.url, fileName: path.basename(result.filePaths[0]) };
  });

  ipcMain.handle('studio:media-replace-photo', async (_e, photoId: string) => {
    if (!mainWindow) return { replaced: false };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Replace Photo',
      properties: ['openFile'],
      filters: photoFilters,
    });
    if (result.canceled || result.filePaths.length === 0) return { replaced: false };
    const ctx = personaManager.getActiveContext();
    await replacePhotoImage(ctx.db, ctx.mediaLibrary, photoId, result.filePaths[0]);
    noteActiveChange('photo');
    return { replaced: true };
  });

  ipcMain.handle(
    'studio:media-update-photo',
    (_e, photoId: string, updates: { caption?: string; altText?: string; tags?: string[] }) => {
      const photo = personaManager.getActiveContext().db.updatePhotoDetails(photoId, updates);
      noteActiveChange('photo');
      return photo;
    }
  );

  ipcMain.handle('studio:media-move-photo', (_e, photoId: string, direction: 'up' | 'down') => {
    personaManager.getActiveContext().db.movePhoto(photoId, direction);
    noteActiveChange('album');
    return { ok: true };
  });

  ipcMain.handle(
    'studio:media-update-album',
    (_e, albumId: string, updates: { title?: string; description?: string; tags?: string[]; coverUrl?: string; postToFeed?: boolean; display?: 'card' | 'expanded' }) => {
      const album = personaManager.getActiveContext().db.updateAlbum(albumId, updates);
      noteActiveChange('album');
      return album;
    }
  );

  ipcMain.handle('studio:media-usage', () => {
    const ctx = personaManager.getActiveContext();
    cleanUpLibrary(ctx.db, ctx.mediaLibrary);
    return ctx.mediaLibrary.storageUsage();
  });

  ipcMain.handle('studio:forget-publish-history', () => {
    personaManager.getActiveContext().db.clearAllPublishLedgers();
    return { ok: true };
  });

  ipcMain.handle('studio:create-item', (_e, input) => {
    const item = personaManager.getActiveContext().db.createItem(input);
    noteActiveChange(String(item?.type || 'post'));
    return item;
  });

  ipcMain.handle('studio:update-item', (_e, itemId: string, updates) => {
    const ctx = personaManager.getActiveContext();
    const item = ctx.db.updateItem(itemId, updates);
    cleanUpLibrary(ctx.db, ctx.mediaLibrary); // a replaced or removed post image
    noteActiveChange(String(item?.type || 'post'));
    return item;
  });

  ipcMain.handle('studio:delete-item', async (_e, itemId: string, options?: { deleteRemote?: boolean }) => {
    const ctx = personaManager.getActiveContext();
    const remoteResults: Array<{ network: 'bluesky' | 'activitypub'; ok: boolean; error?: string }> = [];

    if (options?.deleteRemote) {
      const syndications = ctx.db.getFederatedSyndications(itemId);
      for (const syn of syndications) {
        if (!syn.externalUri) continue;
        if (syn.network === 'bluesky') {
          const bsky = ctx.db.getBlueskyFederationSettings({ includeSecret: true });
          if (bsky.enabled && bsky.handle && bsky.appPassword) {
            const res = await new AtprotoBridge().deletePost(
              { handle: bsky.handle, pdsUrl: bsky.pdsUrl, appPassword: bsky.appPassword },
              syn.externalUri
            );
            remoteResults.push({ network: 'bluesky', ok: res.ok, ...(res.error ? { error: res.error } : {}) });
          }
        } else if (syn.network === 'activitypub') {
          const ap = ctx.db.getActivityPubFederationSettings({ includeSecret: true });
          if (ap.enabled && ap.rsaPrivateKeyPem) {
            const profile = ctx.db.getProfile();
            const actorId = buildActorId(profile.siteUrl);
            const deleteAct = buildDeleteNoteActivity({ actorId, noteId: syn.externalUri });
            const bridge = new ActivityPubBridge();
            const followers = ctx.db.getApFollowers();
            let delivered = 0;
            let lastError = '';
            const seenInboxes = new Set<string>();
            for (const f of followers) {
              if (!f.inboxUrl || seenInboxes.has(f.inboxUrl)) continue;
              seenInboxes.add(f.inboxUrl);
              const res = await bridge.deliverActivity({
                targetInboxUrl: f.inboxUrl,
                activity: deleteAct,
                actorId,
                rsaPrivateKeyPem: ap.rsaPrivateKeyPem,
              });
              if (res.ok) delivered++;
              else if (res.error) lastError = res.error;
            }
            remoteResults.push({
              network: 'activitypub',
              ok: followers.length === 0 || delivered > 0,
              ...(lastError && delivered === 0 ? { error: lastError } : {}),
            });
          }
        }
      }
    }

    ctx.db.deleteItem(itemId);
    ctx.db.deleteFederatedDataForItem(itemId);
    cleanUpLibrary(ctx.db, ctx.mediaLibrary);
    noteActiveChange('deleted item');
    return { ok: true, deleted: true, remoteResults };
  });

  ipcMain.handle('studio:add-friend', (_e, input) => {
    const personaId = personaManager.getActivePersonaId();
    const friend = personaManager.getActiveContext().db.addOrUpdateFriend(input);
    if (scheduler.getPersonaSchedule(personaId).autoPublish.enabled && friend?.siteUrl) {
      // Pull the new friend's site straight away so their posts show up without a Sync All
      pullInBackground(personaId, (ctx) => ctx.ringCrawler.crawlFriendSite(friend.siteUrl));
    }
    noteLocalChange(personaId, 'friend');
    return friend;
  });

  ipcMain.handle('studio:update-friend', (_e, friendId: string, updates) => {
    return personaManager.getActiveContext().db.updateFriend(String(friendId), updates || {});
  });

  ipcMain.handle('studio:rotate-keys', () => {
    return personaManager.getActiveContext().db.rotateSigningKeys();
  });

  // Pins only the candidate key whose fingerprint the user reviewed in the key-change dialog
  ipcMain.handle('studio:trust-friend-key', (_e, friendId: string, expectedFingerprint: string) => {
    return personaManager.getActiveContext().db.trustNewFriendKey(String(friendId), String(expectedFingerprint || ''));
  });

  ipcMain.handle(
    'studio:set-proxy-settings',
    async (_e, input: { enabled?: boolean; proxyUrl?: string }, options?: { allowPlaintext?: boolean }) => {
    const rawUrl = typeof input?.proxyUrl === 'string' ? input.proxyUrl.trim() : '';
    if (rawUrl) {
      parseProxyUrl(rawUrl);
    }
    const updated = personaManager.getActiveContext().db.setProxySettings(
      { enabled: input?.enabled, proxyUrl: rawUrl },
      { allowPlaintext: options?.allowPlaintext === true }
    );
    await applyWindowProxy();
    return updated;
  }
  );

  ipcMain.handle('studio:get-security-status', () => getSecurityStatus());

  ipcMain.handle('studio:set-friend-visibility', (_e, friendId: string, visibility: 'private' | 'public') => {
    const friend = personaManager.getActiveContext().db.setFriendVisibility(friendId, visibility);
    noteActiveChange('friend');
    return friend;
  });

  ipcMain.handle('studio:set-friend-circle', (_e, friendId: string, inCircle: boolean) => {
    const db = personaManager.getActiveContext().db;
    if (Boolean(inCircle)) {
      const existing = db.getFriends().find((f) => f.id === friendId);
      if (existing && existing.connectionState !== 'friend') {
        throw new Error('Complete a Friend Handshake with this person before adding them to Your Circle.');
      }
    }
    const friend = db.setFriendInCircle(friendId, Boolean(inCircle));
    noteActiveChange('friend');
    return friend;
  });

  ipcMain.handle('studio:delete-friend', (_e, friendId: string) => {
    personaManager.getActiveContext().db.deleteFriend(friendId);
    noteActiveChange('friend');
    return { ok: true };
  });

  ipcMain.handle('studio:set-moderation', (_e, siteUrl: string, action: ModerationAction | null) => {
    return personaManager.getActiveContext().db.setModeration(siteUrl, action);
  });

  ipcMain.handle('studio:update-webring', (_e, ringId: string, updates) => {
    return personaManager.getActiveContext().db.updateWebring(ringId, updates);
  });

  ipcMain.handle('studio:delete-webring', (_e, ringId: string) => {
    personaManager.getActiveContext().db.deleteWebring(ringId);
    return { ok: true };
  });

  // Manual syncs and publishes share the scheduler's per-persona lock, capturing personaId once
  const withActiveLock = <T>(fn: (personaId: string, ctx: ActivePersonaContext) => Promise<T>) => {
    const personaId = personaManager.getActivePersonaId();
    return scheduler.runExclusive(personaId, () =>
      personaManager.withPersonaContext(personaId, (ctx) => fn(personaId, ctx))
    );
  };

  // Syncs one friend by site address. Reading a local folder as their site is for development only.
  ipcMain.handle('studio:crawl-friend', async (_e, siteUrl: string, localDirOverride?: string) => {
    const localDir = !app.isPackaged && typeof localDirOverride === 'string' && localDirOverride ? localDirOverride : undefined;
    return withActiveLock((_personaId, ctx) => ctx.ringCrawler.crawlFriendSite(String(siteUrl || ''), localDir));
  });

  ipcMain.handle('studio:crawl-all-friends', async (event) => {
    return withActiveLock(async (_personaId, ctx) => {
      // A proxy that can't be unlocked stops the run (ProxyUnavailableError) before anything connects
      try {
        ctx.ringCrawler.assertCanSync();
      } catch (err) {
        pushSecurityStatus(true);
        throw err;
      }
      const results = await ctx.ringCrawler.crawlAllFriends({
        // Progress for the Sync button: counts only, nothing about the sites
        onProgress: ({ done, total }) => {
          if (!event.sender.isDestroyed()) event.sender.send('studio:sync-progress', { done, total });
        },
      });
      await notifyWebringHubs(ctx);
      return results;
    });
  });

  // Webring Hubs (optional, per persona; see docs/architecture/webring-hub.md)
  // Re-reads /api/info (title, extensions) for hubs not checked within a day
  ipcMain.handle('studio:webring-hub-list', () => personaManager.getActiveContext().webringHubService.refreshStaleInfo());
  ipcMain.handle('studio:webring-hub-add', (_e, url: string) =>
    personaManager.getActiveContext().webringHubService.add(String(url || ''))
  );
  ipcMain.handle('studio:webring-hub-remove', (_e, url: string, options?: { force?: boolean }) =>
    personaManager.getActiveContext().webringHubService.remove(String(url || ''), { force: options?.force === true })
  );
  ipcMain.handle('studio:webring-hub-search', (_e, url: string, query: string, options?: { limit?: number; offset?: number }) =>
    personaManager
      .getActiveContext()
      .webringHubService.search(String(url || ''), String(query || ''), {
        limit: Number(options?.limit) || undefined,
        offset: Number(options?.offset) || undefined,
      })
  );
  ipcMain.handle('studio:webring-hub-set-listed', (_e, url: string, listed: boolean) =>
    withActiveLock(() => {
      const { webringHubService } = personaManager.getActiveContext();
      return listed ? webringHubService.listSite(String(url || '')) : webringHubService.unlistSite(String(url || ''));
    })
  );
  ipcMain.handle('studio:webring-hub-check-key', (_e, siteUrl: string) =>
    personaManager.getActiveContext().webringHubService.checkKeyWithWebringHubs(String(siteUrl || ''))
  );
  ipcMain.handle(
    'studio:webring-hub-approve-auth',
    (_e, req: HubAuthChallengeRequest, optInExtensions?: string[]) =>
      personaManager
        .getActiveContext()
        .webringHubService.approveAuthChallenge(req, Array.isArray(optInExtensions) ? optInExtensions : [])
  );
  ipcMain.handle(
    'studio:webring-hub-launch',
    async (_e, url: string, targetPath?: string, optInExtensions?: string[]) => {
      const launchUrl = await personaManager
        .getActiveContext()
        .webringHubService.createSignedLaunchUrl(
          String(url || ''),
          typeof targetPath === 'string' ? targetPath : '/',
          Array.isArray(optInExtensions) ? optInExtensions : []
        );
      await shell.openExternal(launchUrl);
      return { ok: true };
    }
  );
  ipcMain.handle('studio:webring-hub-opt-out', (_e, url: string, extensionId: string) =>
    personaManager
      .getActiveContext()
      .webringHubService.optOutExtension(String(url || ''), String(extensionId || ''))
  );
  ipcMain.handle('studio:webring-hub-set-ping-enabled', (_e, url: string, enabled: boolean) =>
    personaManager.getActiveContext().webringHubService.setPingEnabled(String(url || ''), Boolean(enabled))
  );
  ipcMain.handle('studio:webring-hub-ping-now', () =>
    withActiveLock((_personaId, ctx) => ctx.webringHubService.emitPublishPings())
  );

  // Phase C4: Community membership, visibility, sessions & member ring navigation
  ipcMain.handle('studio:community-lookup', (_e, url: string) =>
    personaManager.getActiveContext().webringHubService.lookupCommunity(String(url || ''))
  );
  ipcMain.handle(
    'studio:community-join',
    (_e, url: string, opts?: { visibility?: 'private' | 'members' | 'public'; webringOptIn?: boolean; message?: string }) =>
      withActiveLock((_personaId, ctx) =>
        ctx.webringHubService.joinCommunity(String(url || ''), opts || {})
      )
  );
  ipcMain.handle(
    'studio:community-set-visibility',
    (_e, url: string, visibility: 'private' | 'members' | 'public', webringOptIn: boolean) =>
      withActiveLock((_personaId, ctx) =>
        ctx.webringHubService.setCommunityVisibility(String(url || ''), visibility, Boolean(webringOptIn))
      )
  );
  ipcMain.handle('studio:community-leave', (_e, url: string) =>
    withActiveLock((_personaId, ctx) => ctx.webringHubService.leaveCommunity(String(url || '')))
  );
  ipcMain.handle('studio:community-refresh-status', (_e, url: string) =>
    withActiveLock((_personaId, ctx) => ctx.webringHubService.refreshCommunityStatus(String(url || '')))
  );
  ipcMain.handle('studio:community-navigate', (_e, url: string, dir: 'next' | 'prev' | 'random', fromDid?: string) =>
    personaManager.getActiveContext().webringHubService.navigateCommunity(String(url || ''), dir, fromDid)
  );
  ipcMain.handle(
    'studio:community-members',
    (_e, url: string, opts?: { q?: string; type?: 'member' | 'hub' | 'all'; limit?: number; offset?: number }) =>
      personaManager.getActiveContext().webringHubService.listCommunityMembers(String(url || ''), opts || {})
  );
  ipcMain.handle(
    'studio:hub-feed-get-cached',
    (_e, hubUrl: string, options?: { before?: string; limit?: number; contentType?: string }) =>
      personaManager.getActiveContext().hubFeedService.getCachedFeed(String(hubUrl || ''), {
        before: typeof options?.before === 'string' ? options.before : undefined,
        limit: Number(options?.limit) || undefined,
        contentType: (options?.contentType as never) || undefined,
      })
  );
  ipcMain.handle(
    'studio:hub-feed-fetch',
    async (_e, hubUrl: string, options?: { before?: string; limit?: number; contentType?: string }) => {
      try {
        return await personaManager.getActiveContext().hubFeedService.fetchFeedPage(String(hubUrl || ''), {
          before: typeof options?.before === 'string' ? options.before : undefined,
          limit: Number(options?.limit) || undefined,
          contentType: (options?.contentType as never) || undefined,
        });
      } catch (err) {
        if (err instanceof ProxyUnavailableError) pushSecurityStatus(true);
        throw err;
      }
    }
  );
  ipcMain.handle('studio:hub-feed-clear-cache', (_e, hubUrl?: string) => {
    personaManager
      .getActiveContext()
      .db.clearHubFeedCache(typeof hubUrl === 'string' && hubUrl.trim() ? hubUrl : undefined);
    return { ok: true };
  });

  ipcMain.handle('studio:ring-request-join', async (_e, hubUrl: string) => {
    const personaId = personaManager.getActivePersonaId();
    const request = await personaManager.getActiveContext().ringService.requestToJoin(hubUrl);
    if (scheduler.getPersonaSchedule(personaId).autoPublish.enabled) {
      // Pick up the ring's member list as soon as the maintainer has published it
      pullInBackground(personaId, (ctx) => ctx.ringService.syncJoinedRings());
    }
    noteLocalChange(personaId, 'webring');
    return request;
  });

  ipcMain.handle('studio:ring-review-request', async (_e, link: string) => {
    return await personaManager.getActiveContext().ringService.reviewRequest(link);
  });

  ipcMain.handle(
    'studio:ring-decide-request',
    async (_e, link: string, decision: 'approve' | 'decline' | 'ban', reason?: string) => {
      const outcome = await personaManager.getActiveContext().ringService.decideRequest(link, decision, reason);
      // An approval only reaches the new member once the ring's files are published
      noteActiveChange('webring');
      return outcome;
    }
  );

  // "I added you" links and the "Added you" list (local only)
  ipcMain.handle('studio:friend-notice-create', (_e, friendSiteUrl: string) => {
    return personaManager.getActiveContext().ringService.createFriendNotice(String(friendSiteUrl)).link;
  });
  ipcMain.handle('studio:friend-notice-review', async (_e, link: string) => {
    return await personaManager.getActiveContext().ringService.reviewFriendNotice(String(link));
  });
  ipcMain.handle('studio:friend-notice-accept', async (_e, link: string) => {
    const personaId = personaManager.getActivePersonaId();
    const accepted = await personaManager.getActiveContext().ringService.acceptFriendNotice(String(link));
    noteLocalChange(personaId, 'friend');
    return accepted;
  });
  ipcMain.handle('studio:friend-notice-dismiss', (_e, siteUrl: string) => {
    personaManager.getActiveContext().db.dismissFriendNotice(String(siteUrl));
    return { ok: true };
  });
  // v2 Mutual Friend Handshakes (serverless links + optional Hub blind mailbox)
  ipcMain.handle(
    'studio:set-friend-connection-state',
    (_e, friendIdOrUrl: string, state: 'following' | 'pending_out' | 'pending_in' | 'friend') => {
      const personaId = personaManager.getActivePersonaId();
      const updated = personaManager
        .getActiveContext()
        .db.setFriendConnectionState(String(friendIdOrUrl), state);
      noteLocalChange(personaId, 'friend');
      return updated;
    }
  );
  ipcMain.handle(
    'studio:friend-handshake-create',
    (_e, recipientSiteUrl: string, kind: 'request' | 'accept' = 'request', note?: string) => {
      const personaId = personaManager.getActivePersonaId();
      const res = personaManager
        .getActiveContext()
        .ringService.createFriendHandshake(String(recipientSiteUrl), kind, note);
      noteLocalChange(personaId, 'friend');
      return res;
    }
  );
  ipcMain.handle('studio:friend-handshake-review', async (_e, linkOrToken: string) => {
    return await personaManager.getActiveContext().ringService.reviewFriendHandshake(String(linkOrToken));
  });
  ipcMain.handle('studio:friend-handshake-accept', async (_e, linkOrToken: string) => {
    try {
      const personaId = personaManager.getActivePersonaId();
      const res = await personaManager.getActiveContext().ringService.acceptFriendHandshake(String(linkOrToken));
      noteLocalChange(personaId, 'friend');
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle(
    'studio:friend-handshake-hub-send',
    async (_e, hubUrl: string, recipientSiteUrl: string, kind: 'request' | 'accept' = 'request', note?: string) => {
      const ctx = personaManager.getActiveContext();
      const { document, link } = ctx.ringService.createFriendHandshake(String(recipientSiteUrl), kind, note);
      const client = new HubHandshakeClient(ctx.db);
      const sent = await client.sendHandshake(String(hubUrl), kind, String(recipientSiteUrl), document);
      return { ...sent, link, document };
    }
  );
  ipcMain.handle('studio:friend-handshake-hub-sync', async (_e, hubUrl: string) => {
    const ctx = personaManager.getActiveContext();
    const client = new HubHandshakeClient(ctx.db);
    await client.registerMailbox(String(hubUrl), 'anyone');
    const envelopes = await client.pullEnvelopes(String(hubUrl));
    const ackIds: number[] = [];
    let accepted = 0;
    let pendingRequests = 0;
    for (const env of envelopes) {
      if (!env.payload) {
        ackIds.push(env.id);
        continue;
      }
      try {
        const token = Buffer.from(JSON.stringify(env.payload), 'utf8').toString('base64url');
        if (env.kind === 'accept') {
          await ctx.ringService.acceptFriendHandshake(token);
          accepted++;
        } else if (env.kind === 'request') {
          const review = await ctx.ringService.reviewFriendHandshake(token);
          if (review.state !== 'blocked') {
            ctx.db.addOrUpdateFriend({
              siteUrl: review.sender.siteUrl,
              displayName: review.sender.displayName,
              avatarUrl: review.sender.avatarUrl,
              did: review.sender.did,
              connectionState: review.state === 'already-friend' ? 'friend' : 'pending_in',
              x25519PublicKey: review.sender.x25519PublicKey,
            });
            pendingRequests++;
          }
        }
        ackIds.push(env.id);
      } catch {
        // Leave malformed/unverified envelopes un-acked or skip safely
      }
    }
    if (ackIds.length > 0) {
      await client.ackEnvelopes(String(hubUrl), ackIds);
    }
    return { pulled: envelopes.length, accepted, pendingRequests };
  });
  // Rollback notices: a friend served an older copy of a document than one already verified
  ipcMain.handle('studio:friend-sync-notice-dismiss', (_e, siteUrl: string, doc: string) => {
    personaManager.getActiveContext().db.dismissFriendSyncNotice(String(siteUrl), 'rollback_blocked', String(doc));
    return { ok: true };
  });

  ipcMain.handle('studio:ring-sync-all', async () => {
    return withActiveLock(async () => {
      const { ringService } = personaManager.getActiveContext();
      return {
        joined: await ringService.syncJoinedRings(),
        hosted: await ringService.syncHostedRings(),
      };
    });
  });

  ipcMain.handle('studio:get-schedule', () => scheduleOverview());

  ipcMain.handle(
    'studio:set-schedule',
    async (
      _e,
      change:
        | {
            personaId: string;
            sync?: Record<string, unknown>;
            publish?: Record<string, unknown>;
            autoPublish?: Record<string, unknown>;
          }
        | { app: Partial<Pick<SchedulerConfig, 'runInBackground' | 'startAtLogin' | 'paused' | 'notifyOnFailure'>> }
    ) => {
      if ('app' in change) {
        const config = scheduler.setAppSettings(change.app);
        applyLoginItem(config);
        if (change.app.paused !== undefined) await autoPublisher.refresh();
      } else {
        scheduler.setPersonaSchedule(change.personaId, {
          sync: change.sync as Parameters<Scheduler['setPersonaSchedule']>[1]['sync'],
          publish: change.publish as Parameters<Scheduler['setPersonaSchedule']>[1]['publish'],
          autoPublish: change.autoPublish as Parameters<Scheduler['setPersonaSchedule']>[1]['autoPublish'],
        });
        // Turning auto-publish on picks up changes already waiting; turning it off cancels a pending one
        if (change.autoPublish) await autoPublisher.refresh([change.personaId]);
      }
      refreshTrayMenu();
      return scheduleOverview();
    }
  );

  ipcMain.handle('studio:run-job-now', async (_e, personaId: string, job: ScheduledJobKind) => {
    const result = await scheduler.runNow(personaId, job);
    return { result, overview: scheduleOverview() };
  });

  ipcMain.handle(
    'studio:auto-publish-now',
    async (_e, personaId: string, options?: { includeAgentChanges?: boolean }) => {
      const result = await autoPublisher.publishNow(String(personaId), {
        includeAgentChanges: options?.includeAgentChanges === true,
      });
      pushSecurityStatus(true);
      return { result, overview: scheduleOverview() };
    }
  );

  // Agent changes held for review (the review panel), and releasing them
  ipcMain.handle('studio:get-agent-changes', () => personaManager.getActiveContext().db.getHeldAgentChanges());
  ipcMain.handle('studio:release-agent-changes', () => {
    const personaId = personaManager.getActivePersonaId();
    personaManager.getActiveContext().db.clearHeldAgentChanges();
    const status = autoPublisher.approveAgentChanges(personaId);
    pushSecurityStatus(true);
    return status;
  });

  ipcMain.handle('studio:auto-publish-cancel', (_e, personaId: string) => {
    autoPublisher.cancel(String(personaId));
    return scheduleOverview();
  });

  ipcMain.handle('studio:hosted-ring-create', (_e, input: { name: string; description?: string }) => {
    const ring = personaManager.getActiveContext().db.createHostedRing(input);
    noteActiveChange('webring');
    return ring;
  });

  ipcMain.handle('studio:hosted-ring-update', (_e, ringId: string, updates) => {
    return personaManager.getActiveContext().db.updateHostedRing(ringId, updates);
  });

  ipcMain.handle('studio:hosted-ring-delete', (_e, ringId: string) => {
    personaManager.getActiveContext().db.deleteHostedRing(ringId);
    noteActiveChange('webring');
    return { ok: true };
  });

  ipcMain.handle('studio:host-legacy-ring',(_e, joinedRingId: string) => {
    return personaManager.getActiveContext().db.hostLegacyRing(joinedRingId);
  });

  ipcMain.handle('studio:hosted-ring-preview', (_e, ringId: string) => {
    return personaManager.getActiveContext().siteGenerator.buildRingPagePreviewHtml(ringId);
  });

  ipcMain.handle(
    'studio:hosted-ring-member',
    (
      _e,
      ringId: string,
      siteUrl: string,
      change: { action: 'remove' | 'ban' | 'unban' | 'hide' | 'show' | 'up' | 'down'; reason?: string }
    ) => {
      const { db } = personaManager.getActiveContext();
      switch (change.action) {
        case 'remove':
          return db.removeRingMember(ringId, siteUrl);
        case 'ban':
          return db.banRingMember(ringId, { siteUrl, reason: change.reason });
        case 'unban':
          return db.unbanRingMember(ringId, siteUrl);
        case 'hide':
        case 'show':
          return db.setRingMemberHidden(ringId, siteUrl, change.action === 'hide');
        case 'up':
        case 'down':
          return db.moveRingMember(ringId, siteUrl, change.action);
      }
    }
  );

  // The only way to change the export folder: the user picks it here, and it's checked and saved
  // in main (the window can't set the path, and MCP never can)
  ipcMain.handle('studio:choose-export-folder', () => pickExportFolder());

  // SFTP key file: picked here, never sent by the window. Returns only the file name to show.
  ipcMain.handle('studio:pick-sftp-key', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose your SSH private key file',
      properties: ['openFile', 'showHiddenFiles'],
      securityScopedBookmarks: true,
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    masBookmarks?.record(res.filePaths[0], res.bookmarks);
    const ctx = personaManager.getActiveContext();
    ctx.db.updateProfile({
      publishSettings: { ...ctx.db.getProfile().publishSettings, sftpPrivateKeyPath: res.filePaths[0], sftpAuthMethod: 'privateKey' },
    });
    return { fileName: path.basename(res.filePaths[0]) };
  });

  // The SFTP server key pinned for the current host, forgetting it, and trusting a changed one
  const sftpTarget = () => {
    const settings = personaManager.getActiveContext().db.getProfile().publishSettings;
    return { host: settings.host || '', port: settings.port || 22 };
  };
  ipcMain.handle('studio:get-sftp-host-key', () => {
    const { host, port } = sftpTarget();
    const db = personaManager.getActiveContext().db;
    return { pinned: host ? db.getSftpHostKey(host, port) : null, mismatch: db.getSftpHostKeyMismatch() };
  });
  ipcMain.handle('studio:forget-sftp-host-key', () => {
    const { host, port } = sftpTarget();
    if (host) personaManager.getActiveContext().db.forgetSftpHostKey(host, port);
    return { ok: true };
  });
  ipcMain.handle('studio:trust-sftp-host-key', (_e, presentedFingerprint: string) =>
    personaManager.getActiveContext().db.trustSftpHostKey(String(presentedFingerprint || ''))
  );

  // Exports to the saved folder; with none saved, the user picks one first. The window never
  // supplies a path (any first argument is ignored).
  ipcMain.handle('studio:export-local', async (_e, _ignored?: unknown, options?: { includeAgentChanges?: boolean }) => {
    if (!personaManager.getActiveContext().db.getProfile().publishSettings.exportPath) {
      const chosen = await pickExportFolder();
      if (!chosen) {
        return { success: false, mode: 'local', destination: '', filesPublished: 0, message: 'Export cancelled: no folder chosen.' };
      }
    }
    return withActiveLock(async (personaId, ctx) => {
      releaseHeldChangesFor(personaId, ctx, options?.includeAgentChanges === true);
      const result = await publishTo(ctx, 'local', publishPaths());
      if (result.success) scheduleWebringHubFollowUp(personaId);
      return result;
    });
  });

  ipcMain.handle('studio:test-export-preview', async (_e, openInBrowser?: boolean) => {
    const ctx = personaManager.getActiveContext();
    const previewDir = path.join(app.getPath('userData'), `test-preview-site-${ctx.persona.id}`);
    const result = await localPreviewServer.runTestExportAndServe(ctx.siteGenerator, previewDir);
    if (openInBrowser && result.previewUrl) {
      await shell.openExternal(result.previewUrl);
    }
    return result;
  });

  ipcMain.handle('studio:open-external', async (_e, url: string) => {
    if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
      await shell.openExternal(url);
    }
    return { ok: true };
  });

  // A Media Library image (studio-media://local/<path> or media/<path>) in the computer's image viewer
  ipcMain.handle('studio:open-media', async (_e, url: string) => {
    if (typeof url !== 'string') return { ok: false };
    const relative = url.startsWith('studio-media:')
      ? decodeURIComponent(new URL(url).pathname.replace(/^\/+/, '')).replace(/^media\//, '')
      : url.replace(/^media\//, '');
    const file = personaManager.getActiveContext().mediaLibrary.resolveLocalUrl(`media/${relative}`);
    if (!file || !fs.existsSync(file)) return { ok: false };
    return { ok: (await shell.openPath(file)) === '' };
  });

  // The Publish tab sends its current form; save it, then publish with the saved settings
  const publishWithSettings = (destination: PublishDestination, settings: unknown, includeAgentChanges = false) =>
    withActiveLock(async (personaId, ctx) => {
      releaseHeldChangesFor(personaId, ctx, includeAgentChanges);
      const currentProfile = ctx.db.getProfile();
      ctx.db.updateProfile({
        publishSettings: {
          ...currentProfile.publishSettings,
          ...((settings as object) || {}),
        },
      });
      const result = await publishTo(ctx, destination, publishPaths());
      if (result.success) scheduleWebringHubFollowUp(personaId);
      return result;
    });

  ipcMain.handle('studio:publish-remote', async (_e, settings, options?: { includeAgentChanges?: boolean }) =>
    publishWithSettings('remote', settings, options?.includeAgentChanges === true)
  );

  ipcMain.handle('studio:publish-github', async (_e, settings, options?: { includeAgentChanges?: boolean }) =>
    publishWithSettings('github', settings, options?.includeAgentChanges === true)
  );

  ipcMain.handle('studio:publish-relay', async (_e, settings, options?: { includeAgentChanges?: boolean }) =>
    publishWithSettings('relay', settings, options?.includeAgentChanges === true)
  );

  ipcMain.handle('studio:relay-probe', async (_e, relayUrl: string) =>
    personaManager.getActiveContext().sitePublisher.probeRelay(String(relayUrl || ''))
  );

  ipcMain.handle(
    'studio:relay-claim',
    async (_e, params: { relayUrl: string; handle: string; inviteCode?: string }) => {
      const ctx = personaManager.getActiveContext();
      const relayUrl = String(params?.relayUrl || '').trim().replace(/\/+$/, '');
      const handle = String(params?.handle || '').trim().toLowerCase().replace(/^~+/, '');
      const inviteCode = params?.inviteCode ? String(params.inviteCode).trim() : undefined;
      const result = await ctx.sitePublisher.claimRelaySlot({ relayUrl, handle, inviteCode });
      if (result.ok && result.siteUrl) {
        const current = ctx.db.getProfile();
        ctx.db.updateProfile({
          siteUrl: result.siteUrl,
          publishSettings: {
            ...current.publishSettings,
            deployMethod: 'relay',
            hubFeaturesEnabled: true,
            relayUrl,
            relayHandle: result.handle || handle,
            ...(inviteCode ? { relayInviteCode: inviteCode } : {}),
          },
        });
      }
      return result;
    }
  );

  ipcMain.handle('studio:unpublish-old-host', async (_e, method: 'github' | 'remote' | 'relay') => {
    const ctx = personaManager.getActiveContext();
    const settings = ctx.db.withStoredCredentials(ctx.db.getProfile().publishSettings);
    if (method === 'github') {
      return ctx.sitePublisher.unpublishGitHubPages(settings);
    }
    if (method === 'relay') {
      return ctx.sitePublisher.unpublishRelay(settings);
    }
    return ctx.sitePublisher.unpublishRemoteHost(settings);
  });

  // Guided setup (shared with the MCP tools through setupService)
  ipcMain.handle('studio:setup-status', (_e, options?: { checkGitHub?: boolean }) =>
    getSetupStatus(personaManager.getActiveContext(), { checkGitHub: Boolean(options?.checkGitHub) })
  );
  ipcMain.handle('studio:github-login-start', async () => {
    const login = await githubDeviceLogin.start();
    return { ...login, configured: true };
  });
  ipcMain.handle('studio:github-login-available', () => githubDeviceLogin.isConfigured());
  ipcMain.handle('studio:github-login-poll', async (_e, loginId: string, options?: { allowPlaintext?: boolean }) => {
    const result = await githubDeviceLogin.poll(String(loginId || ''));
    if (result.status !== 'approved') return result;
    // The token goes straight to the persona's sealed settings; the window never sees it
    const user = await connectGitHub(personaManager.getActiveContext(), result.token, {}, {
      allowPlaintext: options?.allowPlaintext === true,
    });
    return { status: 'approved', login: user.login };
  });
  ipcMain.handle('studio:github-connect-token', async (_e, token: string, options?: { allowPlaintext?: boolean }) =>
    connectGitHub(personaManager.getActiveContext(), String(token || ''), {}, {
      allowPlaintext: options?.allowPlaintext === true,
    })
  );
  ipcMain.handle(
    'studio:setup-configure-site',
    (
      _e,
      options?: {
        owner?: string;
        repoName?: string;
        branch?: string;
        allowAddressChange?: boolean;
        allowExistingRepo?: boolean;
      }
    ) =>
      configureGitHubSite(personaManager.getActiveContext(), {
        owner: typeof options?.owner === 'string' && options.owner.trim() ? options.owner.trim() : undefined,
        repoName: typeof options?.repoName === 'string' && options.repoName.trim() ? options.repoName.trim() : undefined,
        branch: typeof options?.branch === 'string' && options.branch.trim() ? options.branch.trim() : undefined,
        allowAddressChange: options?.allowAddressChange === true,
        allowExistingRepo: options?.allowExistingRepo === true,
      })
  );
  ipcMain.handle('studio:setup-publish', async (_e, options?: { includeAgentChanges?: boolean }) => {
    const personaId = personaManager.getActivePersonaId();
    releaseHeldChangesFor(personaId, personaManager.getActiveContext(), options?.includeAgentChanges === true);
    const result = await publishGitHubSite(personaManager.getActiveContext(), publishPaths());
    if (result.success) scheduleWebringHubFollowUp(personaId);
    refreshTrayMenu();
    return result;
  });
  ipcMain.handle('studio:setup-check-live', () => checkLiveSite(personaManager.getActiveContext()));
  ipcMain.handle('studio:setup-dismiss', (_e, dismissed: boolean) => {
    dismissSetup(personaManager.getActiveContext(), dismissed !== false);
    return { ok: true };
  });

  ipcMain.handle('studio:check-github-repo', async (_e, settings) => {
    const ctx = personaManager.getActiveContext();
    // The form shows a placeholder for a saved token; use the stored one in that case
    return await ctx.sitePublisher.checkGitHubRepo(ctx.db.withStoredCredentials(settings));
  });

  ipcMain.handle('studio:open-path', async (_e, targetPath: string) => {
    if (typeof targetPath !== 'string' || !targetPath.trim()) return { ok: false };
    const resolved = path.resolve(targetPath);
    // Only the persona's own folders: its export, its test preview, its media library and the logs
    const ctx = personaManager.getActiveContext();
    const allowedRoots = [
      ctx.db.getProfile().publishSettings?.exportPath,
      path.join(app.getPath('userData'), `test-preview-site-${ctx.persona.id}`),
      ctx.mediaLibrary.rootDir,
      app.getPath('logs'),
    ]
      .filter((p): p is string => Boolean(p && p.trim()))
      .map((p) => path.resolve(p));
    const isAllowed = allowedRoots.some(
      (root) => resolved === root || resolved.startsWith(root + path.sep)
    );
    if (!isAllowed) {
      throw new Error("Studio only opens this persona's export, preview, media and log folders.");
    }
    await shell.openPath(resolved);
    return { ok: true };
  });

  ipcMain.handle('studio:copy-text', (_e, text: string) => {
    clipboard.writeText(String(text ?? ''));
    return { ok: true };
  });

  ipcMain.handle('studio:get-mcp-info', () => {
    const cliScriptPath = path.resolve(__dirname, 'mcp/cli.js');
    return {
      status: mcpHttpServer.getStatus(),
      // The developer tool runner exists only in dev builds
      devTools: !app.isPackaged,
      cliScriptPath,
      userDataDir: app.getPath('userData'),
      tools: webringMcpServer.getTools(),
      resources: webringMcpServer.getResources(),
      prompts: webringMcpServer.getPrompts(),
      activityLog: webringMcpServer.getActivityLog(),
      readOnlyMode: webringMcpServer.isReadOnlyMode(),
      allowPrivateData: webringMcpServer.isPrivateDataAllowed(),
      pendingApprovals: webringMcpServer.listPendingApprovals(),
      approvalHistory: webringMcpServer.listApprovalHistory(),
    };
  });

  ipcMain.handle('studio:set-mcp-read-only', (_e, enabled: boolean) => {
    webringMcpServer.setReadOnlyMode(Boolean(enabled));
    return { readOnlyMode: webringMcpServer.isReadOnlyMode() };
  });

  // "Allow agents to read private data": only this IPC (the MCP tab) changes it, never a tool
  ipcMain.handle('studio:set-mcp-private-data', (_e, enabled: boolean) => {
    webringMcpServer.setAllowPrivateData(enabled === true);
    return { allowPrivateData: webringMcpServer.isPrivateDataAllowed() };
  });

  ipcMain.handle('studio:resolve-mcp-approval', async (_e, id: string, approved: boolean) => {
    return await webringMcpServer.resolveApproval(String(id), approved === true);
  });
  ipcMain.handle('studio:deny-all-mcp-approvals', () => ({ denied: webringMcpServer.denyAllApprovals() }));

  ipcMain.handle('studio:mcp-list-workspace-tokens', (_e, workspaceId?: string) => {
    return mcpHttpServer.listWorkspaceTokens(workspaceId ? String(workspaceId) : undefined);
  });

  ipcMain.handle('studio:mcp-create-workspace-token', (_e, workspaceId: string, label?: string) => {
    const wid = String(workspaceId || '').trim();
    const exists = personaManager.listWorkspaces().workspaces.some((w) => w.id === wid);
    if (!exists) throw new Error(`Workspace "${wid}" not found.`);
    return mcpHttpServer.createWorkspaceToken(wid, label);
  });

  ipcMain.handle('studio:mcp-revoke-workspace-token', (_e, tokenId: string) => {
    return { revoked: mcpHttpServer.revokeWorkspaceToken(String(tokenId || '')) };
  });

  // Developer builds only: run an MCP tool from the MCP tab as an agent would (same tiers,
  // read-only mode and approval modal). Packaged builds have no way for the window to call tools.
  if (!app.isPackaged) {
    ipcMain.handle('studio:dev-run-mcp-tool', async (_e, toolName: string, args?: Record<string, unknown>) =>
      webringMcpServer.executeToolCall(String(toolName), args && typeof args === 'object' ? args : {}, {
        enforcePolicy: true,
      })
    );
  }

  // Settings -> Data (Dashboard, Database diagnostics/maintenance, Backup & Restore)
  ipcMain.handle('studio:data-get-dashboard', () => dataManagement.getDashboardSummary());
  ipcMain.handle('studio:data-get-db-status', () => dataManagement.getDatabaseStatus());
  ipcMain.handle('studio:data-get-settings', () => dataManagement.loadSettings());
  ipcMain.handle('studio:data-save-settings', (_e, patch) => dataManagement.saveSettings(patch || {}));
  ipcMain.handle('studio:data-choose-backup-folder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose Backup Destination Folder',
      properties: ['openDirectory', 'createDirectory'],
      securityScopedBookmarks: true,
    });
    if (result.canceled || !result.filePaths[0]) return null;
    masBookmarks?.record(result.filePaths[0], result.bookmarks);
    return result.filePaths[0];
  });
  ipcMain.handle('studio:data-pick-restore-file', async () => {
    const settings = dataManagement.loadSettings();
    const result = await dialog.showOpenDialog({
      title: 'Select SQLite Database Backup to Restore',
      defaultPath: settings.backupDir && fs.existsSync(settings.backupDir) ? settings.backupDir : undefined,
      filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });
  ipcMain.handle('studio:data-list-backups', () => dataManagement.listBackups());
  ipcMain.handle('studio:data-run-backup', (_e, options) => dataManagement.runBackup(options || {}));
  ipcMain.handle('studio:data-delete-backup', (_e, filePath: string) => {
    dataManagement.deleteBackup(String(filePath));
    return { ok: true };
  });
  ipcMain.handle('studio:data-restore-backup', (_e, filePath: string, personaId?: string) =>
    dataManagement.restoreBackup(String(filePath), personaId ? String(personaId) : undefined)
  );
  ipcMain.handle('studio:data-pick-vault-export', async () => {
    const ctx = personaManager.getActiveContext();
    const slug = (ctx.persona.label || 'persona').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'persona';
    const stamp = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog({
      title: 'Export Encrypted Portable Recovery Vault',
      defaultPath: `${slug}-${stamp}.circlestudio-vault`,
      filters: [{ name: 'Circle Studio Recovery Vault', extensions: ['circlestudio-vault'] }],
    });
    if (result.canceled || !result.filePath) return null;
    return result.filePath;
  });
  ipcMain.handle('studio:data-pick-vault-import', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Circle Studio Recovery Vault (.circlestudio-vault)',
      filters: [{ name: 'Circle Studio Recovery Vault', extensions: ['circlestudio-vault', 'webring-vault'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });
  ipcMain.handle(
    'studio:data-export-vault',
    (_e, filePath: string, passphrase: string, options?: { includePublishCredentials?: boolean }) =>
      dataManagement.exportPortableVault(String(filePath), String(passphrase || ''), options || {})
  );
  ipcMain.handle('studio:data-inspect-vault', (_e, filePath: string) =>
    dataManagement.inspectPortableVaultFile(String(filePath))
  );
  ipcMain.handle(
    'studio:data-restore-vault',
    (_e, filePath: string, passphrase: string, personaId?: string) =>
      dataManagement.restorePortableVault(
        String(filePath),
        String(passphrase || ''),
        personaId ? String(personaId) : undefined
      )
  );
  ipcMain.handle('studio:data-seed-rotate', (_e, wordCount?: 12 | 24) =>
    dataManagement.rotateKeyToSeedPhrase(wordCount === 24 ? 24 : 12)
  );
  ipcMain.handle('studio:data-seed-preview', (_e, phrase: string) =>
    dataManagement.previewSeedPhraseKey(String(phrase || ''))
  );
  ipcMain.handle('studio:data-seed-restore', (_e, phrase: string) =>
    dataManagement.restoreKeyFromSeedPhrase(String(phrase || ''))
  );
  ipcMain.handle('studio:get-key-backup-status', () =>
    personaManager.getActiveContext().db.getKeyBackupStatus()
  );
  ipcMain.handle(
    'studio:record-key-backup',
    (_e, patch: { seedPhraseBackedUpAt?: string; lastVaultExportAt?: string; dismissedReminder?: boolean }) =>
      personaManager.getActiveContext().db.recordKeyBackup(patch || {})
  );
  ipcMain.handle('studio:get-feed-ranking', () =>
    personaManager.getActiveContext().db.getFeedRankingConfig()
  );
  ipcMain.handle('studio:set-feed-ranking', (_e, config: Record<string, unknown>) =>
    personaManager.getActiveContext().db.setFeedRankingConfig(config || {})
  );
  // Phase L2: Local Agentic Memory & Private Notes
  ipcMain.handle('studio:memory-stats', () =>
    personaManager.getActiveContext().db.getMemoryStats()
  );
  ipcMain.handle('studio:memory-search', (_e, opts?: Record<string, unknown>) =>
    personaManager.getActiveContext().db.searchMemory((opts || {}) as Parameters<typeof personaManager.getActiveContext extends () => { db: infer D } ? D extends { searchMemory: infer F } ? F : never : never>[0])
  );
  ipcMain.handle('studio:memory-recall', (_e, opts?: { topic?: string; person?: string; maxItems?: number }) =>
    personaManager.getActiveContext().db.recallMemoryContext(opts || {})
  );
  ipcMain.handle('studio:memory-notes-list', (_e, opts?: Record<string, unknown>) =>
    personaManager.getActiveContext().db.listMemoryNotes((opts || {}) as {
      query?: string;
      tag?: string;
      pinnedOnly?: boolean;
      authorKind?: 'human' | 'agent';
      limit?: number;
    })
  );
  ipcMain.handle('studio:memory-notes-create', (_e, input: Record<string, unknown>) =>
    personaManager.getActiveContext().db.createMemoryNote({
      title: String(input?.title || ''),
      content: input?.content !== undefined ? String(input.content) : '',
      tags: Array.isArray(input?.tags) ? input.tags.map(String) : [],
      sourceUrl: input?.sourceUrl !== undefined ? String(input.sourceUrl) : undefined,
      relatedDid: input?.relatedDid !== undefined ? String(input.relatedDid) : undefined,
      authorKind: input?.authorKind === 'agent' ? 'agent' : 'human',
      pinned: Boolean(input?.pinned),
    })
  );
  ipcMain.handle('studio:memory-notes-update', (_e, id: string, updates: Record<string, unknown>) =>
    personaManager.getActiveContext().db.updateMemoryNote(String(id || ''), updates || {})
  );
  ipcMain.handle('studio:memory-notes-delete', (_e, id: string) =>
    personaManager.getActiveContext().db.deleteMemoryNote(String(id || ''))
  );
  ipcMain.handle('studio:memory-notes-promote', (_e, id: string) =>
    personaManager.getActiveContext().db.promoteMemoryNoteToPost(String(id || ''))
  );
  // Toolsmith: Local-only sandboxed JS tools & generated static Markdown subpages
  ipcMain.handle('studio:tools-list', () => personaManager.getActiveContext().db.listUserTools());
  ipcMain.handle('studio:tools-save', (_e, input: Record<string, unknown>) => {
    const rawCaps = Array.isArray(input?.capabilities) ? input.capabilities : [];
    const capabilities = rawCaps.filter(isValidToolCapability) as ToolCapability[];
    return personaManager.getActiveContext().db.saveUserTool({
      id: typeof input?.id === 'string' && input.id.trim() ? input.id.trim() : undefined,
      name: String(input?.name || ''),
      description: typeof input?.description === 'string' ? input.description : '',
      code: String(input?.code || ''),
      capabilities,
    });
  });
  ipcMain.handle('studio:tools-delete', (_e, toolId: string) =>
    personaManager.getActiveContext().db.deleteUserTool(String(toolId || ''))
  );
  ipcMain.handle('studio:tools-run', async (_e, opts: Record<string, unknown>) => {
    const db = personaManager.getActiveContext().db;
    const toolId = typeof opts?.toolId === 'string' ? opts.toolId.trim() : '';
    let code = '';
    let capabilities: ToolCapability[] = [];
    if (toolId) {
      const saved = db.getUserTool(toolId);
      if (!saved) throw new Error(`Tool "${toolId}" not found.`);
      code = saved.code;
      capabilities = saved.capabilities;
    } else {
      code = String(opts?.code || '');
      const rawCaps = Array.isArray(opts?.capabilities) ? opts.capabilities : [];
      capabilities = rawCaps.filter(isValidToolCapability) as ToolCapability[];
    }
    const input =
      opts?.input && typeof opts.input === 'object' && !Array.isArray(opts.input)
        ? (opts.input as Record<string, unknown>)
        : {};
    const timeoutMs =
      typeof opts?.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs)
        ? opts.timeoutMs
        : undefined;
    const result = await executeSandboxedTool(db, {
      code,
      capabilities,
      input,
      toolId: toolId || undefined,
      timeoutMs,
      applyMemoryNotes: opts?.applyMemoryNotes === true,
      applyStaticBlocks: opts?.applyStaticBlocks === true,
    });
    if (toolId) db.recordUserToolRun(toolId);
    return result;
  });
  ipcMain.handle('studio:tool-pages-list', () => personaManager.getActiveContext().db.listToolPages());
  ipcMain.handle('studio:tool-pages-delete', (_e, slug: string) =>
    personaManager.getActiveContext().db.deleteToolPage(String(slug || ''))
  );
  // Local LLM Agent Bridge (Ollama / LM Studio / OpenAI-compatible localhost server)
  const localLlmStore = () =>
    new LocalLlmConfigStore(app.getPath('userData'), {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plainText: string) => safeStorage.encryptString(plainText),
      decrypt: (cipherText: Buffer) => safeStorage.decryptString(cipherText),
    });
  ipcMain.handle('studio:local-llm-get-config', () => localLlmStore().getConfig());
  ipcMain.handle('studio:local-llm-save-config', (_e, patch: Record<string, unknown>) =>
    localLlmStore().saveConfig({
      provider: patch?.provider as LocalLlmProvider | undefined,
      baseUrl: typeof patch?.baseUrl === 'string' ? patch.baseUrl : undefined,
      model: typeof patch?.model === 'string' ? patch.model : undefined,
      allowNonLoopback:
        patch?.allowNonLoopback !== undefined ? Boolean(patch.allowNonLoopback) : undefined,
      maxToolSteps:
        typeof patch?.maxToolSteps === 'number' ? patch.maxToolSteps : undefined,
      temperature:
        typeof patch?.temperature === 'number' ? patch.temperature : undefined,
      apiKey: typeof patch?.apiKey === 'string' ? patch.apiKey : undefined,
    })
  );
  ipcMain.handle('studio:local-llm-probe', () => probeLocalLlmProviders());
  ipcMain.handle('studio:local-llm-models', (_e, opts?: Record<string, unknown>) => {
    const store = localLlmStore();
    const cfg = store.getConfig();
    const baseUrl = typeof opts?.baseUrl === 'string' && opts.baseUrl.trim() ? opts.baseUrl.trim() : cfg.baseUrl;
    const allowNonLoopback =
      opts?.allowNonLoopback !== undefined ? Boolean(opts.allowNonLoopback) : cfg.allowNonLoopback;
    return listLocalLlmModels(baseUrl, {
      allowNonLoopback,
      apiKey: store.getDecryptedApiKey() || undefined,
    });
  });
  ipcMain.handle('studio:local-llm-chat', async (_e, opts: Record<string, unknown>) => {
    const store = localLlmStore();
    const cfg = store.getConfig();
    const userMessage = String(opts?.userMessage || '').trim();
    if (!userMessage) {
      throw new Error('Message is required.');
    }
    const history = Array.isArray(opts?.history)
      ? (opts.history as Array<{ role: 'user' | 'assistant'; content: string }>)
      : [];
    const activePersonaId = personaManager.getActiveContext().persona.id;
    return runLocalLlmAgentTurn(webringMcpServer, cfg, {
      userMessage,
      history,
      personaId: activePersonaId,
      apiKey: store.getDecryptedApiKey() || undefined,
    });
  });
  ipcMain.handle('studio:local-llm-generate-tool', async (_e, prompt: string) => {
    const store = localLlmStore();
    const cfg = store.getConfig();
    return generateToolsmithScript(cfg, String(prompt || ''), {
      apiKey: store.getDecryptedApiKey() || undefined,
    });
  });
  // Mobile Companion Phase 2: Paired PWA Devices, E2EE Snapshot Push & Auto-Publishing Command Poller
  ipcMain.handle('studio:mobile-devices-list', () =>
    personaManager.getActiveContext().db.listPairedMobileDevices()
  );
  ipcMain.handle('studio:mobile-device-pair', async (_e, opts: Record<string, unknown>) => {
    const ctx = personaManager.getActiveContext();
    const res = await pairMobileDevice(ctx.db, {
      hubUrl: String(opts?.hubUrl || ''),
      deviceLabel: typeof opts?.deviceLabel === 'string' ? opts.deviceLabel : undefined,
      allowAutoPublish: opts?.allowAutoPublish !== false,
    });
    // Push an initial E2EE feed snapshot right away so the phone has data on first open
    try {
      await syncMobileBridgeForHub(ctx.db, res.device.hubUrl);
    } catch {
      // Non-fatal; user can tap Sync Now later
    }
    return res;
  });
  ipcMain.handle('studio:mobile-device-revoke', async (_e, deviceId: string) =>
    revokeMobileDevice(personaManager.getActiveContext().db, String(deviceId || ''))
  );
  ipcMain.handle('studio:mobile-sync-now', async () => {
    const ctx = personaManager.getActiveContext();
    return scheduler.runExclusive(ctx.persona.id, () =>
      syncAllMobileBridges(ctx.db, {
        onFriendAdded: async (_friendId, siteUrl) => {
          await ctx.ringCrawler.crawlFriendSite(siteUrl).catch(() => {});
        },
        onAutoPublish: async () => {
          const dest = resolveMobileAutoPublishDestination(ctx, ctx.persona.id);
          const res = await runScheduledPublish(ctx, dest, false, publishPaths());
          handleJobFinished(ctx.persona.id, 'publish', res, 'Mobile auto-publish');
        },
      })
    );
  });
  // Phase 2 / Epic 2: Agent Draft Annotations & Steering Rules
  ipcMain.handle('studio:steering-annotations-list', (_e, opts?: { draftId?: string; status?: 'revision_requested' | 'resolved' | 'all' }) =>
    personaManager.getActiveContext().db.listDraftAnnotations(opts || {})
  );
  ipcMain.handle(
    'studio:steering-annotations-save-batch',
    (
      _e,
      input: {
        draftId: string;
        annotations: Array<{
          category: 'FACTUAL' | 'SECURITY' | 'TONE_STYLE' | 'ARCHITECTURAL';
          targetSnippet: string;
          feedback: string;
          instruction: string;
        }>;
      }
    ) => {
      const ctx = personaManager.getActiveContext();
      const saved = (input?.annotations || []).map((a) =>
        ctx.db.saveDraftAnnotation({
          draftId: String(input.draftId || ''),
          personaId: ctx.persona.id,
          category: a.category,
          targetSnippet: a.targetSnippet,
          feedback: a.feedback,
          instruction: a.instruction,
        })
      );
      return saved;
    }
  );
  ipcMain.handle('studio:steering-rules-list', (_e, opts?: { category?: 'FACTUAL' | 'SECURITY' | 'TONE_STYLE' | 'ARCHITECTURAL'; activeOnly?: boolean }) =>
    personaManager.getActiveContext().db.listSteeringRules(opts || {})
  );
  ipcMain.handle(
    'studio:steering-rules-create',
    (
      _e,
      input: {
        category: 'FACTUAL' | 'SECURITY' | 'TONE_STYLE' | 'ARCHITECTURAL';
        ruleSummary: string;
        ruleDetails: string;
        originatingAnnotationId?: string;
        tags?: string[];
      }
    ) => {
      const ctx = personaManager.getActiveContext();
      return ctx.db.recordSteeringRule({
        personaId: ctx.persona.id,
        category: input.category,
        ruleSummary: input.ruleSummary,
        ruleDetails: input.ruleDetails,
        originatingAnnotationId: input.originatingAnnotationId,
        tags: input.tags,
      });
    }
  );
  ipcMain.handle(
    'studio:steering-rules-update',
    (
      _e,
      id: string,
      patch: {
        category?: 'FACTUAL' | 'SECURITY' | 'TONE_STYLE' | 'ARCHITECTURAL';
        ruleSummary?: string;
        ruleDetails?: string;
        isActive?: boolean;
        tags?: string[];
      }
    ) => personaManager.getActiveContext().db.updateSteeringRule(String(id || ''), patch || {})
  );
  ipcMain.handle('studio:steering-rules-delete', (_e, id: string) =>
    personaManager.getActiveContext().db.deleteSteeringRule(String(id || ''))
  );
  // Phase 3 / Epic 1: Knowledge Guild Starter Presets
  ipcMain.handle(
    'studio:apply-guild-preset',
    (
      _e,
      input: {
        presetId: string;
        createWorkspace?: boolean;
        workspaceName?: string;
        createCompanionPersonas?: boolean;
      }
    ) => {
      if (!isGuildPresetId(input?.presetId)) {
        throw new Error(`Unknown guild preset: ${String(input?.presetId)}`);
      }
      return applyGuildPreset(personaManager, {
        presetId: input.presetId,
        createWorkspace: input.createWorkspace,
        workspaceName: input.workspaceName,
        createCompanionPersonas: input.createCompanionPersonas,
      });
    }
  );
  // Phase C: M-of-N Social Recovery
  ipcMain.handle('studio:recovery-get-state', () => {
    const ctx = personaManager.getActiveContext();
    const friends = ctx.db
      .getFriends()
      .filter((f) => Boolean(f.pinnedPublicKeyPem && f.did))
      .map((f) => ({
        did: f.did,
        siteUrl: f.siteUrl,
        displayName: f.displayName || f.handle || f.siteUrl,
        publicKeyPem: f.pinnedPublicKeyPem!,
      }));
    return {
      policy: ctx.db.getSocialRecoveryPolicy(),
      eligibleFriends: friends,
      health: ctx.db.getGuardianHealthReport(),
    };
  });
  ipcMain.handle('studio:recovery-set-policy', (_e, threshold: number, guardianSiteUrls: string[]) => {
    const ctx = personaManager.getActiveContext();
    return ctx.db.setSocialRecoveryPolicy(Number(threshold), Array.isArray(guardianSiteUrls) ? guardianSiteUrls : []);
  });
  ipcMain.handle('studio:recovery-clear-policy', () => {
    personaManager.getActiveContext().db.clearSocialRecoveryPolicy();
    return { ok: true };
  });
  ipcMain.handle('studio:recovery-create-request', (_e, oldPublicKeyPem: string) =>
    personaManager.getActiveContext().db.createSocialRecoveryRequestForLostKey(String(oldPublicKeyPem || ''))
  );
  ipcMain.handle('studio:recovery-cosign', (_e, requestObj: unknown) =>
    personaManager.getActiveContext().db.coSignFriendRecoveryRequest(requestObj)
  );
  ipcMain.handle('studio:recovery-apply-cert', (_e, certObj: unknown) =>
    personaManager.getActiveContext().db.applySocialRecoveryCertificate(certObj)
  );
  // Phase E1: Client-Side Bluesky (ATProto) Federation
  const atprotoBridge = new AtprotoBridge();

  ipcMain.handle('studio:fed-bluesky-get', () => {
    const ctx = personaManager.getActiveContext();
    return {
      settings: ctx.db.getBlueskyFederationSettings({ includeSecret: false }),
      syndications: ctx.db.getFederatedSyndications(),
      replies: ctx.db.getFederatedReplies(),
    };
  });

  ipcMain.handle(
    'studio:fed-bluesky-save',
    (_e, patch: Record<string, unknown>, options?: { allowPlaintext?: boolean }) => {
      const ctx = personaManager.getActiveContext();
      return ctx.db.saveBlueskyFederationSettings(patch || {}, options);
    }
  );

  ipcMain.handle('studio:fed-bluesky-clear', () => {
    personaManager.getActiveContext().db.clearBlueskyFederationSettings();
    return { ok: true };
  });

  ipcMain.handle(
    'studio:fed-bluesky-test',
    async (_e, override?: { handle?: string; pdsUrl?: string; appPassword?: string }) => {
      const ctx = personaManager.getActiveContext();
      const stored = ctx.db.getBlueskyFederationSettings({ includeSecret: true });
      const handle = String(override?.handle ?? stored.handle ?? '').trim();
      const pdsUrl = String(override?.pdsUrl ?? stored.pdsUrl ?? 'https://bsky.social').trim();
      const rawPass = override?.appPassword;
      const appPassword =
        rawPass && rawPass !== STORED_SECRET_PLACEHOLDER ? String(rawPass).trim() : stored.appPassword || '';
      const result = await atprotoBridge.testConnection({ handle, pdsUrl, appPassword });
      if (result.ok && result.did) {
        ctx.db.saveBlueskyFederationSettings({
          enabled: true,
          handle: result.handle || handle,
          pdsUrl: result.pdsUrl || pdsUrl,
          did: result.did,
          ...(rawPass && rawPass !== STORED_SECRET_PLACEHOLDER ? { appPassword } : {}),
        });
      }
      return result;
    }
  );

  ipcMain.handle('studio:fed-bluesky-crosspost', async (_e, itemId: string) => {
    const ctx = personaManager.getActiveContext();
    const stored = ctx.db.getBlueskyFederationSettings({ includeSecret: true });
    if (!stored.enabled || !stored.handle || !stored.appPassword) {
      return { ok: false, error: 'Connect your Bluesky account in Settings → Federation first.' };
    }
    const item = ctx.db.getItems().find((i) => i.id === itemId);
    if (!item) {
      return { ok: false, error: 'Post not found.' };
    }
    if (item.audience === 'friends') {
      return {
        ok: false,
        error: 'Friends-only posts cannot be cross-posted to Bluesky.',
      };
    }
    const res = await atprotoBridge.crossPostItem(
      { handle: stored.handle, pdsUrl: stored.pdsUrl, appPassword: stored.appPassword },
      {
        itemId: item.id,
        title: item.title,
        commentary: item.commentary,
        canonicalUrl: item.canonicalUrl || item.targetUrl || '',
        tags: item.tags,
      }
    );
    ctx.db.recordFederatedSyndication({
      itemId: item.id,
      network: 'bluesky',
      externalUri: res.uri || '',
      externalCid: res.cid || '',
      webUrl: res.webUrl || '',
      postedAt: new Date().toISOString(),
      lastError: res.ok ? '' : res.error || 'Unknown error',
    });
    return res;
  });

  ipcMain.handle('studio:fed-bluesky-pull-replies', async (_e, itemId?: string) => {
    const ctx = personaManager.getActiveContext();
    const stored = ctx.db.getBlueskyFederationSettings({ includeSecret: true });
    if (!stored.enabled || !stored.handle || !stored.appPassword) {
      return { ok: false, pulled: 0, replies: [], error: 'Bluesky is not connected.' };
    }
    const syndications = ctx.db
      .getFederatedSyndications(itemId)
      .filter((s) => s.network === 'bluesky' && s.externalUri && s.externalCid);
    let totalPulled = 0;
    for (const syn of syndications) {
      const pulled = await atprotoBridge.pullRepliesForPost(
        { handle: stored.handle, pdsUrl: stored.pdsUrl, appPassword: stored.appPassword },
        syn.itemId,
        syn.externalUri,
        syn.externalCid
      );
      ctx.db.upsertFederatedReplies(pulled);
      totalPulled += pulled.length;
    }
    return {
      ok: true,
      pulled: totalPulled,
      replies: ctx.db.getFederatedReplies(itemId),
    };
  });

  ipcMain.handle(
    'studio:fed-bluesky-reply',
    async (
      _e,
      params: {
        itemId: string;
        text: string;
        rootUri: string;
        rootCid: string;
        parentUri: string;
        parentCid: string;
      }
    ) => {
      const ctx = personaManager.getActiveContext();
      const stored = ctx.db.getBlueskyFederationSettings({ includeSecret: true });
      if (!stored.enabled || !stored.handle || !stored.appPassword) {
        return { ok: false, error: 'Bluesky is not connected.' };
      }
      const res = await atprotoBridge.replyToPost(
        { handle: stored.handle, pdsUrl: stored.pdsUrl, appPassword: stored.appPassword },
        {
          text: String(params?.text || ''),
          rootUri: String(params?.rootUri || ''),
          rootCid: String(params?.rootCid || ''),
          parentUri: String(params?.parentUri || ''),
          parentCid: String(params?.parentCid || ''),
        }
      );
      if (res.ok && res.uri && res.cid) {
        ctx.db.upsertFederatedReplies([
          {
            id: `bsky:${res.uri}`,
            itemId: String(params.itemId || ''),
            network: 'bluesky',
            externalUri: res.uri,
            externalCid: res.cid,
            rootUri: String(params.rootUri || ''),
            rootCid: String(params.rootCid || ''),
            authorHandle: stored.handle,
            authorName: ctx.db.getProfile().displayName || stored.handle,
            authorAvatar: '',
            body: String(params.text || '').trim(),
            webUrl: res.webUrl || '',
            createdAt: new Date().toISOString(),
          },
        ]);
      }
      return res;
    }
  );

  // Phase E2: Client-Side ActivityPub / Fediverse Federation
  const apBridge = new ActivityPubBridge();

  ipcMain.handle('studio:fed-ap-get', () => {
    const ctx = personaManager.getActiveContext();
    return {
      settings: ctx.db.getActivityPubFederationSettings({ includeSecret: false }),
      followers: ctx.db.getApFollowers(),
    };
  });

  ipcMain.handle('studio:fed-ap-save', (_e, patch: Record<string, unknown>) => {
    const ctx = personaManager.getActiveContext();
    return ctx.db.saveActivityPubFederationSettings(patch || {});
  });

  ipcMain.handle('studio:fed-ap-clear', async () => {
    const ctx = personaManager.getActiveContext();
    const ap = ctx.db.getActivityPubFederationSettings({ includeSecret: false });
    let mailboxReleased = false;
    if (ap.mailboxHubUrl && ap.handle) {
      try {
        const { publicKeyPem, privateKeyPem } = ctx.db.getKeys();
        const keyRotations = ctx.db.getKeyRotations();
        const res = await apBridge.unregisterMailbox({
          mailboxHubUrl: ap.mailboxHubUrl,
          handle: ap.handle,
          ed25519PrivateKeyPem: privateKeyPem,
          ed25519PublicKeyPem: publicKeyPem,
          keyRotations,
        });
        mailboxReleased = res.ok;
      } catch {
        // Best-effort: still clear local settings if offline or Hub is unreachable
      }
    }
    ctx.db.clearActivityPubFederationSettings();
    return { ok: true, mailboxReleased };
  });

  ipcMain.handle(
    'studio:fed-ap-register-mailbox',
    async (_e, params: { mailboxHubUrl: string; handle: string }) => {
      const ctx = personaManager.getActiveContext();
      const profile = ctx.db.getProfile();
      const { publicKeyPem, privateKeyPem } = ctx.db.getKeys();
      const res = await apBridge.registerMailbox({
        mailboxHubUrl: String(params?.mailboxHubUrl || ''),
        handle: String(params?.handle || ''),
        did: profile.did,
        siteUrl: profile.siteUrl,
        ed25519PublicKeyPem: publicKeyPem,
        ed25519PrivateKeyPem: privateKeyPem,
      });
      if (res.ok && res.inboxUrl && res.handle) {
        ctx.db.saveActivityPubFederationSettings({
          enabled: true,
          handle: res.handle,
          mailboxHubUrl: String(params?.mailboxHubUrl || '').trim().replace(/\/+$/, ''),
          inboxUrl: res.inboxUrl,
        });
      }
      return res;
    }
  );

  ipcMain.handle('studio:fed-ap-pull-mailbox', async () => {
    const ctx = personaManager.getActiveContext();
    const ap = ctx.db.getActivityPubFederationSettings({ includeSecret: true });
    if (!ap.enabled || !ap.mailboxHubUrl || !ap.handle || !ap.rsaPrivateKeyPem) {
      return { ok: false, processed: 0, newFollowers: 0, newReplies: 0, error: 'ActivityPub mailbox is not configured.' };
    }
    const profile = ctx.db.getProfile();
    const { publicKeyPem, privateKeyPem } = ctx.db.getKeys();
    const keyRotations = ctx.db.getKeyRotations();
    const pulled = await apBridge.pullMailboxEnvelopes({
      mailboxHubUrl: ap.mailboxHubUrl,
      handle: ap.handle,
      ed25519PrivateKeyPem: privateKeyPem,
      ed25519PublicKeyPem: publicKeyPem,
      keyRotations,
    });
    if (!pulled.ok) {
      return { ok: false, processed: 0, newFollowers: 0, newReplies: 0, error: pulled.error || 'Pull failed.' };
    }

    const actorId = buildActorId(profile.siteUrl);
    const ackIds: number[] = [];
    let newFollowers = 0;
    let newReplies = 0;

    for (const env of pulled.envelopes) {
      ackIds.push(env.id);
      const act = env.body;
      if (!act || typeof act !== 'object') continue;
      const type = String(act.type || '');

      if (type === 'Follow' && typeof act.actor === 'string') {
        const remote = await apBridge.fetchRemoteActorInbox(act.actor);
        if (remote) {
          ctx.db.upsertApFollower({
            actorId: act.actor,
            inboxUrl: remote.inboxUrl,
            handle: remote.handle,
            displayName: remote.displayName,
            followedAt: env.receivedAt || new Date().toISOString(),
          });
          newFollowers++;
          // Deliver signed Accept(Follow) directly from Studio
          await apBridge.deliverActivity({
            targetInboxUrl: remote.inboxUrl,
            actorId,
            rsaPrivateKeyPem: ap.rsaPrivateKeyPem,
            activity: {
              '@context': 'https://www.w3.org/ns/activitystreams',
              id: `${actorId}#accept-${env.id}-${Date.now()}`,
              type: 'Accept',
              actor: actorId,
              object: act,
            },
          });
        }
      } else if (type === 'Undo' && act.object && typeof act.object === 'object') {
        const inner = act.object as Record<string, unknown>;
        if (String(inner.type || '') === 'Follow' && typeof act.actor === 'string') {
          ctx.db.removeApFollower(act.actor);
        }
      } else if (type === 'Create' && act.object && typeof act.object === 'object') {
        const obj = act.object as Record<string, unknown>;
        if (String(obj.type || '') === 'Note' && typeof obj.id === 'string') {
          const authorActor = String(obj.attributedTo || act.actor || '');
          const handle = deriveHandleFromActorUrl(authorActor);
          const content = stripActivityPubHtml(String(obj.content || ''));
          const inReplyTo = typeof obj.inReplyTo === 'string' ? obj.inReplyTo : '';
          ctx.db.upsertFederatedReplies([
            {
              id: `ap:${obj.id}`,
              itemId: inReplyTo || 'inbox',
              network: 'activitypub',
              externalUri: obj.id,
              externalCid: '',
              rootUri: inReplyTo || obj.id,
              rootCid: '',
              authorHandle: handle,
              authorName: handle.split('@')[0] || 'Fediverse User',
              authorAvatar: '',
              body: content,
              webUrl: typeof obj.url === 'string' ? obj.url : obj.id,
              createdAt: String(obj.published || env.receivedAt || new Date().toISOString()),
            },
          ]);
          newReplies++;
        }
      }
    }

    if (ackIds.length > 0) {
      await apBridge.ackMailboxEnvelopes({
        mailboxHubUrl: ap.mailboxHubUrl,
        handle: ap.handle,
        ids: ackIds,
        ed25519PrivateKeyPem: privateKeyPem,
        ed25519PublicKeyPem: publicKeyPem,
        keyRotations,
      });
    }

    return {
      ok: true,
      processed: ackIds.length,
      newFollowers,
      newReplies,
    };
  });

  ipcMain.handle('studio:fed-ap-crosspost', async (_e, itemId: string) => {
    const ctx = personaManager.getActiveContext();
    const ap = ctx.db.getActivityPubFederationSettings({ includeSecret: true });
    if (!ap.enabled || !ap.rsaPrivateKeyPem) {
      return { ok: false, delivered: 0, error: 'Enable ActivityPub in Settings → Federation first.' };
    }
    const item = ctx.db.getItems().find((i) => i.id === itemId);
    if (!item) return { ok: false, delivered: 0, error: 'Post not found.' };
    if (item.audience === 'friends') {
      return {
        ok: false,
        delivered: 0,
        error: 'Friends-only posts cannot be cross-posted to the Fediverse.',
      };
    }
    const profile = ctx.db.getProfile();
    const actorId = buildActorId(profile.siteUrl);
    const activity = buildCreateNoteActivity({
      actorId,
      itemId: item.id,
      title: item.title,
      commentary: item.commentary,
      canonicalUrl: item.canonicalUrl || item.targetUrl || profile.siteUrl,
      tags: item.tags,
    });
    const followers = ctx.db.getApFollowers();
    let delivered = 0;
    let lastError = '';
    const seenInboxes = new Set<string>();
    for (const f of followers) {
      if (!f.inboxUrl || seenInboxes.has(f.inboxUrl)) continue;
      seenInboxes.add(f.inboxUrl);
      const res = await apBridge.deliverActivity({
        targetInboxUrl: f.inboxUrl,
        activity,
        actorId,
        rsaPrivateKeyPem: ap.rsaPrivateKeyPem,
      });
      if (res.ok) delivered++;
      else if (res.error) lastError = res.error;
    }
    const noteId = String((activity.object as Record<string, unknown>)?.id || '');
    ctx.db.recordFederatedSyndication({
      itemId: item.id,
      network: 'activitypub',
      externalUri: noteId,
      externalCid: '',
      webUrl: item.canonicalUrl || profile.siteUrl,
      postedAt: new Date().toISOString(),
      lastError: followers.length === 0 ? '' : delivered > 0 ? '' : lastError,
    });
    return {
      ok: followers.length === 0 || delivered > 0,
      delivered,
      followerCount: followers.length,
      noteId,
      ...(lastError && delivered === 0 ? { error: lastError } : {}),
    };
  });

  ipcMain.handle(
    'studio:fed-ap-reply',
    async (_e, params: { itemId: string; text: string; inReplyTo: string; targetInboxUrl?: string }) => {
      const ctx = personaManager.getActiveContext();
      const ap = ctx.db.getActivityPubFederationSettings({ includeSecret: true });
      if (!ap.enabled || !ap.rsaPrivateKeyPem) {
        return { ok: false, error: 'Enable ActivityPub in Settings → Federation first.' };
      }
      const text = String(params?.text || '').trim();
      if (!text) return { ok: false, error: 'Reply text cannot be empty.' };
      const profile = ctx.db.getProfile();
      const actorId = buildActorId(profile.siteUrl);
      const activity = buildCreateNoteActivity({
        actorId,
        itemId: String(params?.itemId || 'reply'),
        commentary: text,
        canonicalUrl: profile.siteUrl,
        inReplyTo: String(params?.inReplyTo || ''),
      });
      const inboxes = new Set<string>();
      if (params?.targetInboxUrl) inboxes.add(params.targetInboxUrl);
      for (const f of ctx.db.getApFollowers()) {
        if (f.inboxUrl) inboxes.add(f.inboxUrl);
      }
      let delivered = 0;
      for (const inbox of inboxes) {
        const res = await apBridge.deliverActivity({
          targetInboxUrl: inbox,
          activity,
          actorId,
          rsaPrivateKeyPem: ap.rsaPrivateKeyPem,
        });
        if (res.ok) delivered++;
      }
      const noteId = String((activity.object as Record<string, unknown>)?.id || '');
      ctx.db.upsertFederatedReplies([
        {
          id: `ap:${noteId}`,
          itemId: String(params?.itemId || 'inbox'),
          network: 'activitypub',
          externalUri: noteId,
          externalCid: '',
          rootUri: String(params?.inReplyTo || noteId),
          rootCid: '',
          authorHandle: ap.handle || profile.handle || 'me',
          authorName: profile.displayName || ap.handle || 'Me',
          authorAvatar: '',
          body: text,
          webUrl: profile.siteUrl,
          createdAt: new Date().toISOString(),
        },
      ]);
      return { ok: true, delivered, noteId };
    }
  );
  ipcMain.handle('studio:data-compact-db', () => dataManagement.compactActiveDatabase());
  ipcMain.handle('studio:data-check-integrity', () => dataManagement.checkActiveDatabaseIntegrity());
  ipcMain.handle('studio:data-clean-unused-media', () => dataManagement.cleanUnusedMedia());
  ipcMain.handle('studio:data-reveal-path', (_e, targetPath: string) => {
    if (typeof targetPath !== 'string' || !targetPath.trim()) return { ok: false };
    const resolved = path.resolve(targetPath);
    const ctx = personaManager.getActiveContext();
    const settings = dataManagement.loadSettings();
    const allowedRoots = [
      path.resolve(ctx.db.dbPath),
      settings.backupDir ? path.resolve(settings.backupDir) : '',
      path.resolve(path.join(app.getPath('userData'), 'pre-restore-backups')),
    ].filter(Boolean);
    const isAllowed = allowedRoots.some(
      (root) => resolved === root || resolved.startsWith(root + path.sep)
    );
    if (!isAllowed) {
      throw new Error('Studio only reveals its database or configured backup files.');
    }
    shell.showItemInFolder(resolved);
    return { ok: true };
  });
  ipcMain.handle('studio:set-app-theme', (_e, theme: 'dark' | 'light' | 'system') => {
    const valid = theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'dark';
    nativeTheme.themeSource = valid;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#090d16' : '#f8fafc');
    }
    return { ok: true, shouldUseDarkColors: nativeTheme.shouldUseDarkColors };
  });
}

