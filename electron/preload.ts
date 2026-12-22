import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { WebringDeepLinkAction } from '../src/shared/schema';

contextBridge.exposeInMainWorld('studioApi', {
  getBundle: () => ipcRenderer.invoke('studio:get-bundle'),
  listWorkspaces: () => ipcRenderer.invoke('studio:list-workspaces'),
  createWorkspace: (input: unknown) => ipcRenderer.invoke('studio:create-workspace', input),
  updateWorkspace: (workspaceId: string, patch: unknown) =>
    ipcRenderer.invoke('studio:update-workspace', workspaceId, patch),
  switchWorkspace: (workspaceId: string | null) => ipcRenderer.invoke('studio:switch-workspace', workspaceId),
  setPersonaWorkspaces: (personaId: string, workspaceIds: string[]) =>
    ipcRenderer.invoke('studio:set-persona-workspaces', personaId, workspaceIds),
  deleteWorkspace: (workspaceId: string, options?: unknown) =>
    ipcRenderer.invoke('studio:delete-workspace', workspaceId, options),
  listPersonas: () => ipcRenderer.invoke('studio:list-personas'),
  createPersona: (input: unknown) => ipcRenderer.invoke('studio:create-persona', input),
  switchPersona: (personaId: string) => ipcRenderer.invoke('studio:switch-persona', personaId),
  updatePersonaLabel: (personaId: string, label: string) =>
    ipcRenderer.invoke('studio:update-persona-label', personaId, label),
  getPersonaDeletePlan: (personaId: string) =>
    ipcRenderer.invoke('studio:get-persona-delete-plan', personaId),
  deletePersona: (personaId: string, options?: unknown) =>
    ipcRenderer.invoke('studio:delete-persona', personaId, options),
  updateProfile: (updates: unknown, options?: { allowPlaintext?: boolean }) =>
    ipcRenderer.invoke('studio:update-profile', updates, options),
  createAlbum: (input: unknown) => ipcRenderer.invoke('studio:create-album', input),
  deleteAlbum: (albumId: string) => ipcRenderer.invoke('studio:delete-album', albumId),
  addPhoto: (input: unknown) => ipcRenderer.invoke('studio:add-photo', input),
  importPhotos: (albumId: string, filePaths?: string[]) =>
    ipcRenderer.invoke('studio:media-import-photos', albumId, filePaths),
  replacePhoto: (photoId: string) => ipcRenderer.invoke('studio:media-replace-photo', photoId),
  importImage: () => ipcRenderer.invoke('studio:media-import-image'),
  setProfileImage: (kind: 'avatar' | 'banner' | 'mobileBanner', filePath?: string) =>
    ipcRenderer.invoke('studio:profile-set-image', kind, filePath),
  updatePhoto: (photoId: string, updates: unknown) => ipcRenderer.invoke('studio:media-update-photo', photoId, updates),
  movePhoto: (photoId: string, direction: 'up' | 'down') =>
    ipcRenderer.invoke('studio:media-move-photo', photoId, direction),
  updateAlbum: (albumId: string, updates: unknown) => ipcRenderer.invoke('studio:media-update-album', albumId, updates),
  getMediaUsage: () => ipcRenderer.invoke('studio:media-usage'),
  forgetPublishHistory: () => ipcRenderer.invoke('studio:forget-publish-history'),
  // Dropped files carry no path in a sandboxed window; webUtils recovers it
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  deletePhoto: (photoId: string) => ipcRenderer.invoke('studio:delete-photo', photoId),
  createItem: (input: unknown) => ipcRenderer.invoke('studio:create-item', input),
  deleteItem: (itemId: string, options?: { deleteRemote?: boolean }) =>
    ipcRenderer.invoke('studio:delete-item', itemId, options),
  savePost: (canonicalUrl: string) => ipcRenderer.invoke('studio:save-post', canonicalUrl),
  getFeedAlbumPhotos: (albumUrl: string) => ipcRenderer.invoke('studio:get-feed-album-photos', albumUrl),
  markFeedAlbumSeen: (albumUrl: string) => ipcRenderer.invoke('studio:mark-feed-album-seen', albumUrl),
  unsavePost: (savedId: string) => ipcRenderer.invoke('studio:unsave-post', savedId),
  updateSavedNote: (savedId: string, note: string) => ipcRenderer.invoke('studio:saved-note', savedId, note),
  setFeedItemViewed: (canonicalUrl: string, viewed: boolean) =>
    ipcRenderer.invoke('studio:set-feed-item-viewed', canonicalUrl, viewed),
  launchFreshSandbox: (options?: { includeWelcome?: boolean }) =>
    ipcRenderer.invoke('studio:launch-fresh-sandbox', options),
  previewFirstLaunchWelcome: () => ipcRenderer.invoke('studio:preview-first-launch-welcome'),
  quitAndCleanSandbox: () => ipcRenderer.invoke('studio:quit-and-clean-sandbox'),
  listSiteThemes: () => ipcRenderer.invoke('studio:list-site-themes'),
  saveSiteTheme: (input: {
    id?: string;
    name: string;
    description?: string;
    author?: string;
    appearance: Record<string, unknown>;
  }) => ipcRenderer.invoke('studio:save-site-theme', input),
  deleteSiteTheme: (themeId: string) => ipcRenderer.invoke('studio:delete-site-theme', themeId),
  exportSiteTheme: (input: {
    name: string;
    description?: string;
    author?: string;
    appearance: Record<string, unknown>;
  }) => ipcRenderer.invoke('studio:export-site-theme', input),
  importSiteTheme: (options?: { saveToLibrary?: boolean }) =>
    ipcRenderer.invoke('studio:import-site-theme', options),
  setFeedRetention: (days: number) => ipcRenderer.invoke('studio:set-feed-retention', days),
  updateItem: (itemId: string, updates: unknown) => ipcRenderer.invoke('studio:update-item', itemId, updates),
  addFriend: (input: unknown) => ipcRenderer.invoke('studio:add-friend', input),
  updateFriend: (friendId: string, updates: unknown) =>
    ipcRenderer.invoke('studio:update-friend', friendId, updates),
  rotateKeys: () => ipcRenderer.invoke('studio:rotate-keys'),
  trustFriendKey: (friendId: string, expectedFingerprint: string) =>
    ipcRenderer.invoke('studio:trust-friend-key', friendId, expectedFingerprint),
  setProxySettings: (input: { enabled?: boolean; proxyUrl?: string }, options?: { allowPlaintext?: boolean }) =>
    ipcRenderer.invoke('studio:set-proxy-settings', input, options),
  // Keychain and proxy state for the security banner
  getSecurityStatus: () => ipcRenderer.invoke('studio:get-security-status'),
  getAgentChanges: () => ipcRenderer.invoke('studio:get-agent-changes'),
  releaseAgentChanges: () => ipcRenderer.invoke('studio:release-agent-changes'),
  previewClosed: () => ipcRenderer.invoke('studio:preview-closed'),
  onPreviewStopped: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('studio:preview-stopped', listener);
    return () => ipcRenderer.removeListener('studio:preview-stopped', listener);
  },
  onShowAutoPublish: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('studio:show-auto-publish', listener);
    return () => ipcRenderer.removeListener('studio:show-auto-publish', listener);
  },
  onSecurityStatusChanged: (cb: (status: unknown) => void) => {
    const listener = (_e: unknown, status: unknown) => cb(status);
    ipcRenderer.on('studio:security-status-changed', listener);
    return () => ipcRenderer.removeListener('studio:security-status-changed', listener);
  },
  setFriendVisibility: (friendId: string, visibility: 'private' | 'public') =>
    ipcRenderer.invoke('studio:set-friend-visibility', friendId, visibility),
  setFriendCircle: (friendId: string, inCircle: boolean) =>
    ipcRenderer.invoke('studio:set-friend-circle', friendId, inCircle),
  deleteFriend: (friendId: string) => ipcRenderer.invoke('studio:delete-friend', friendId),
  setModeration: (siteUrl: string, action: 'mute' | 'block' | null) =>
    ipcRenderer.invoke('studio:set-moderation', siteUrl, action),
  updateWebring: (ringId: string, updates: unknown) =>
    ipcRenderer.invoke('studio:update-webring', ringId, updates),
  deleteWebring: (ringId: string) => ipcRenderer.invoke('studio:delete-webring', ringId),
  crawlFriend: (siteUrl: string, localDirOverride?: string) =>
    ipcRenderer.invoke('studio:crawl-friend', siteUrl, localDirOverride),
  crawlAllFriends: () => ipcRenderer.invoke('studio:crawl-all-friends'),
  onSyncProgress: (callback: (progress: { done: number; total: number }) => void) => {
    const listener = (_event: unknown, progress: { done: number; total: number }) => callback(progress);
    ipcRenderer.on('studio:sync-progress', listener);
    return () => ipcRenderer.removeListener('studio:sync-progress', listener);
  },
  requestToJoinRing: (hubUrl: string) => ipcRenderer.invoke('studio:ring-request-join', hubUrl),
  reviewRingRequest: (link: string) => ipcRenderer.invoke('studio:ring-review-request', link),
  decideRingRequest: (link: string, decision: 'approve' | 'decline' | 'ban', reason?: string) =>
    ipcRenderer.invoke('studio:ring-decide-request', link, decision, reason),
  syncRings: () => ipcRenderer.invoke('studio:ring-sync-all'),
  listWebringHubs: () => ipcRenderer.invoke('studio:webring-hub-list'),
  addWebringHub: (url: string) => ipcRenderer.invoke('studio:webring-hub-add', url),
  removeWebringHub: (url: string, options?: { force?: boolean }) =>
    ipcRenderer.invoke('studio:webring-hub-remove', url, options),
  searchWebringHub: (url: string, query: string, options?: { limit?: number; offset?: number }) =>
    ipcRenderer.invoke('studio:webring-hub-search', url, query, options),
  setWebringHubListed: (url: string, listed: boolean) =>
    ipcRenderer.invoke('studio:webring-hub-set-listed', url, listed),
  checkKeyWithWebringHubs: (siteUrl: string) => ipcRenderer.invoke('studio:webring-hub-check-key', siteUrl),
  approveWebringHubAuth: (
    req: { hubUrl: string; challengeId: string; nonce: string; requestedExt?: string },
    optInExtensions?: string[]
  ) => ipcRenderer.invoke('studio:webring-hub-approve-auth', req, optInExtensions),
  launchWebringHub: (url: string, targetPath?: string, optInExtensions?: string[]) =>
    ipcRenderer.invoke('studio:webring-hub-launch', url, targetPath, optInExtensions),
  optOutWebringHubExtension: (url: string, extensionId: string) =>
    ipcRenderer.invoke('studio:webring-hub-opt-out', url, extensionId),
  setWebringHubPingEnabled: (url: string, enabled: boolean) =>
    ipcRenderer.invoke('studio:webring-hub-set-ping-enabled', url, enabled),
  pingWebringHubsNow: () => ipcRenderer.invoke('studio:webring-hub-ping-now'),
  communityLookup: (url: string) => ipcRenderer.invoke('studio:community-lookup', url),
  communityJoin: (
    url: string,
    opts?: { visibility?: 'private' | 'members' | 'public'; webringOptIn?: boolean; message?: string }
  ) => ipcRenderer.invoke('studio:community-join', url, opts),
  communitySetVisibility: (url: string, visibility: 'private' | 'members' | 'public', webringOptIn: boolean) =>
    ipcRenderer.invoke('studio:community-set-visibility', url, visibility, webringOptIn),
  communityLeave: (url: string) => ipcRenderer.invoke('studio:community-leave', url),
  communityRefreshStatus: (url: string) => ipcRenderer.invoke('studio:community-refresh-status', url),
  communityNavigate: (url: string, dir: 'next' | 'prev' | 'random', fromDid?: string) =>
    ipcRenderer.invoke('studio:community-navigate', url, dir, fromDid),
  communityMembers: (
    url: string,
    opts?: { q?: string; type?: 'member' | 'hub' | 'all'; limit?: number; offset?: number }
  ) => ipcRenderer.invoke('studio:community-members', url, opts),
  getCachedHubFeed: (url: string, options?: { before?: string; limit?: number; contentType?: string }) =>
    ipcRenderer.invoke('studio:hub-feed-get-cached', url, options),
  fetchHubFeed: (url: string, options?: { before?: string; limit?: number; contentType?: string }) =>
    ipcRenderer.invoke('studio:hub-feed-fetch', url, options),
  clearHubFeedCache: (url?: string) => ipcRenderer.invoke('studio:hub-feed-clear-cache', url),
  createFriendNotice: (friendSiteUrl: string) => ipcRenderer.invoke('studio:friend-notice-create', friendSiteUrl),
  reviewFriendNotice: (link: string) => ipcRenderer.invoke('studio:friend-notice-review', link),
  acceptFriendNotice: (link: string) => ipcRenderer.invoke('studio:friend-notice-accept', link),
  dismissFriendNotice: (siteUrl: string) => ipcRenderer.invoke('studio:friend-notice-dismiss', siteUrl),
  setFriendConnectionState: (friendIdOrUrl: string, state: 'following' | 'pending_out' | 'pending_in' | 'friend') =>
    ipcRenderer.invoke('studio:set-friend-connection-state', friendIdOrUrl, state),
  createFriendHandshake: (recipientSiteUrl: string, kind: 'request' | 'accept' = 'request', note?: string) =>
    ipcRenderer.invoke('studio:friend-handshake-create', recipientSiteUrl, kind, note),
  reviewFriendHandshake: (linkOrToken: string) =>
    ipcRenderer.invoke('studio:friend-handshake-review', linkOrToken),
  acceptFriendHandshake: (linkOrToken: string) =>
    ipcRenderer.invoke('studio:friend-handshake-accept', linkOrToken),
  sendHubFriendHandshake: (hubUrl: string, recipientSiteUrl: string, kind: 'request' | 'accept' = 'request', note?: string) =>
    ipcRenderer.invoke('studio:friend-handshake-hub-send', hubUrl, recipientSiteUrl, kind, note),
  syncHubFriendHandshakes: (hubUrl: string) =>
    ipcRenderer.invoke('studio:friend-handshake-hub-sync', hubUrl),
  dismissFriendSyncNotice: (siteUrl: string, doc: string) =>
    ipcRenderer.invoke('studio:friend-sync-notice-dismiss', siteUrl, doc),
  createHostedRing: (input: { name: string; description?: string }) =>
    ipcRenderer.invoke('studio:hosted-ring-create', input),
  updateHostedRing: (ringId: string, updates: unknown) =>
    ipcRenderer.invoke('studio:hosted-ring-update', ringId, updates),
  deleteHostedRing: (ringId: string) => ipcRenderer.invoke('studio:hosted-ring-delete', ringId),
  hostLegacyRing: (joinedRingId: string) => ipcRenderer.invoke('studio:host-legacy-ring', joinedRingId),
  previewHostedRing: (ringId: string) => ipcRenderer.invoke('studio:hosted-ring-preview', ringId),
  updateRingMember: (
    ringId: string,
    siteUrl: string,
    change: { action: 'remove' | 'ban' | 'unban' | 'hide' | 'show' | 'up' | 'down'; reason?: string }
  ) => ipcRenderer.invoke('studio:hosted-ring-member', ringId, siteUrl, change),
  chooseExportFolder: () => ipcRenderer.invoke('studio:choose-export-folder'),
  pickSftpKey: () => ipcRenderer.invoke('studio:pick-sftp-key'),
  getSftpHostKey: () => ipcRenderer.invoke('studio:get-sftp-host-key'),
  forgetSftpHostKey: () => ipcRenderer.invoke('studio:forget-sftp-host-key'),
  trustSftpHostKey: (presentedFingerprint: string) => ipcRenderer.invoke('studio:trust-sftp-host-key', presentedFingerprint),
  exportLocal: (targetDir?: string, options?: { includeAgentChanges?: boolean }) =>
    ipcRenderer.invoke('studio:export-local', targetDir, options),
  testExportPreview: (openInBrowser?: boolean) =>
    ipcRenderer.invoke('studio:test-export-preview', openInBrowser),
  openExternal: (url: string) => ipcRenderer.invoke('studio:open-external', url),
  openMedia: (url: string) => ipcRenderer.invoke('studio:open-media', url),
  publishRemote: (settings: unknown, options?: { includeAgentChanges?: boolean }) =>
    ipcRenderer.invoke('studio:publish-remote', settings, options),
  publishGithub: (settings: unknown, options?: { includeAgentChanges?: boolean }) =>
    ipcRenderer.invoke('studio:publish-github', settings, options),
  publishRelay: (settings: unknown, options?: { includeAgentChanges?: boolean }) =>
    ipcRenderer.invoke('studio:publish-relay', settings, options),
  probeRelay: (relayUrl: string) => ipcRenderer.invoke('studio:relay-probe', relayUrl),
  claimRelaySlot: (params: { relayUrl: string; handle: string; inviteCode?: string }) =>
    ipcRenderer.invoke('studio:relay-claim', params),
  unpublishOldHost: (method: 'github' | 'remote' | 'relay') =>
    ipcRenderer.invoke('studio:unpublish-old-host', method),
  checkGithubRepo: (settings: unknown) => ipcRenderer.invoke('studio:check-github-repo', settings),
  getSetupStatus: (options?: { checkGitHub?: boolean }) => ipcRenderer.invoke('studio:setup-status', options),
  githubLoginAvailable: () => ipcRenderer.invoke('studio:github-login-available'),
  githubLoginStart: () => ipcRenderer.invoke('studio:github-login-start'),
  githubLoginPoll: (loginId: string, options?: { allowPlaintext?: boolean }) =>
    ipcRenderer.invoke('studio:github-login-poll', loginId, options),
  githubConnectToken: (token: string, options?: { allowPlaintext?: boolean }) =>
    ipcRenderer.invoke('studio:github-connect-token', token, options),
  setupConfigureSite: (options?: {
    owner?: string;
    repoName?: string;
    branch?: string;
    allowAddressChange?: boolean;
    allowExistingRepo?: boolean;
  }) => ipcRenderer.invoke('studio:setup-configure-site', options),
  setupPublish: (options?: { includeAgentChanges?: boolean }) => ipcRenderer.invoke('studio:setup-publish', options),
  setupCheckLive: () => ipcRenderer.invoke('studio:setup-check-live'),
  setupDismiss: (dismissed: boolean) => ipcRenderer.invoke('studio:setup-dismiss', dismissed),
  openPath: (targetPath: string) => ipcRenderer.invoke('studio:open-path', targetPath),
  copyText: (text: string) => ipcRenderer.invoke('studio:copy-text', text),
  getMcpInfo: () => ipcRenderer.invoke('studio:get-mcp-info'),
  setMcpReadOnly: (enabled: boolean) => ipcRenderer.invoke('studio:set-mcp-read-only', enabled),
  setMcpPrivateData: (enabled: boolean) => ipcRenderer.invoke('studio:set-mcp-private-data', enabled),
  resolveMcpApproval: (id: string, approved: boolean) =>
    ipcRenderer.invoke('studio:resolve-mcp-approval', id, approved),
  denyAllMcpApprovals: () => ipcRenderer.invoke('studio:deny-all-mcp-approvals'),
  mcpListWorkspaceTokens: (workspaceId?: string) =>
    ipcRenderer.invoke('studio:mcp-list-workspace-tokens', workspaceId),
  mcpCreateWorkspaceToken: (workspaceId: string, label?: string) =>
    ipcRenderer.invoke('studio:mcp-create-workspace-token', workspaceId, label),
  mcpRevokeWorkspaceToken: (tokenId: string) =>
    ipcRenderer.invoke('studio:mcp-revoke-workspace-token', tokenId),
  // An agent's request was queued for approval (shows the approval modal)
  onMcpApprovalRequested: (cb: (approval: unknown) => void) => {
    const listener = (_e: unknown, approval: unknown) => cb(approval);
    ipcRenderer.on('studio:mcp-approval-requested', listener);
    return () => ipcRenderer.removeListener('studio:mcp-approval-requested', listener);
  },
  // Development builds only (main registers it only when not packaged); goes through MCP policy
  devRunMcpTool: (toolName: string, args?: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:dev-run-mcp-tool', toolName, args),
  onMcpActivity: (callback: (entry: unknown) => void) => {
    const listener = (_event: unknown, entry: unknown) => callback(entry);
    ipcRenderer.on('studio:mcp-activity', listener);
    return () => ipcRenderer.removeListener('studio:mcp-activity', listener);
  },
  getSchedule: () => ipcRenderer.invoke('studio:get-schedule'),
  setSchedule: (change: unknown) => ipcRenderer.invoke('studio:set-schedule', change),
  runJobNow: (personaId: string, job: 'sync' | 'publish') =>
    ipcRenderer.invoke('studio:run-job-now', personaId, job),
  autoPublishNow: (personaId: string, options?: { includeAgentChanges?: boolean }) =>
    ipcRenderer.invoke('studio:auto-publish-now', personaId, options),
  autoPublishCancel: (personaId: string) => ipcRenderer.invoke('studio:auto-publish-cancel', personaId),
  onScheduleUpdated: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('studio:schedule-updated', listener);
    return () => ipcRenderer.removeListener('studio:schedule-updated', listener);
  },
  onRingRequestLink: (callback: (link: string) => void) => {
    const listener = (_event: unknown, link: string) => callback(link);
    ipcRenderer.on('webring:ring-request', listener);
    return () => ipcRenderer.removeListener('webring:ring-request', listener);
  },
  onFriendNoticeLink: (callback: (link: string) => void) => {
    const listener = (_event: unknown, link: string) => callback(link);
    ipcRenderer.on('webring:friend-notice', listener);
    return () => ipcRenderer.removeListener('webring:friend-notice', listener);
  },
  onHubAuthRequest: (
    callback: (req: { hubUrl: string; challengeId: string; nonce: string; requestedExt?: string }) => void
  ) => {
    const listener = (
      _event: unknown,
      req: { hubUrl: string; challengeId: string; nonce: string; requestedExt?: string }
    ) => callback(req);
    ipcRenderer.on('webring:hub-auth', listener);
    return () => ipcRenderer.removeListener('webring:hub-auth', listener);
  },
  onDeepLink: (callback: (action: WebringDeepLinkAction) => void) => {
    const listener = (_event: unknown, action: WebringDeepLinkAction) => callback(action);
    ipcRenderer.on('webring:deep-link', listener);
    return () => ipcRenderer.removeListener('webring:deep-link', listener);
  },
  // Settings -> Data (Dashboard, Database, Backup & Restore)
  getDataDashboard: () => ipcRenderer.invoke('studio:data-get-dashboard'),
  getDatabaseStatus: () => ipcRenderer.invoke('studio:data-get-db-status'),
  getDataSettings: () => ipcRenderer.invoke('studio:data-get-settings'),
  saveDataSettings: (patch: unknown) => ipcRenderer.invoke('studio:data-save-settings', patch),
  chooseBackupFolder: () => ipcRenderer.invoke('studio:data-choose-backup-folder'),
  pickRestoreFile: () => ipcRenderer.invoke('studio:data-pick-restore-file'),
  listBackups: () => ipcRenderer.invoke('studio:data-list-backups'),
  runBackup: (options?: { scope?: 'active' | 'all'; targetDir?: string }) =>
    ipcRenderer.invoke('studio:data-run-backup', options),
  deleteBackup: (filePath: string) => ipcRenderer.invoke('studio:data-delete-backup', filePath),
  restoreBackup: (filePath: string, personaId?: string) =>
    ipcRenderer.invoke('studio:data-restore-backup', filePath, personaId),
  pickVaultExportPath: () => ipcRenderer.invoke('studio:data-pick-vault-export'),
  pickVaultImportPath: () => ipcRenderer.invoke('studio:data-pick-vault-import'),
  exportPortableVault: (filePath: string, passphrase: string, options?: { includePublishCredentials?: boolean }) =>
    ipcRenderer.invoke('studio:data-export-vault', filePath, passphrase, options),
  inspectPortableVault: (filePath: string) => ipcRenderer.invoke('studio:data-inspect-vault', filePath),
  restorePortableVault: (filePath: string, passphrase: string, personaId?: string) =>
    ipcRenderer.invoke('studio:data-restore-vault', filePath, passphrase, personaId),
  rotateKeyToSeedPhrase: (wordCount?: 12 | 24) => ipcRenderer.invoke('studio:data-seed-rotate', wordCount),
  previewSeedPhraseKey: (phrase: string) => ipcRenderer.invoke('studio:data-seed-preview', phrase),
  restoreKeyFromSeedPhrase: (phrase: string) => ipcRenderer.invoke('studio:data-seed-restore', phrase),
  getKeyBackupStatus: () => ipcRenderer.invoke('studio:get-key-backup-status'),
  recordKeyBackup: (patch: { seedPhraseBackedUpAt?: string; lastVaultExportAt?: string; dismissedReminder?: boolean }) =>
    ipcRenderer.invoke('studio:record-key-backup', patch),
  getFeedRanking: () => ipcRenderer.invoke('studio:get-feed-ranking'),
  setFeedRanking: (config: Record<string, unknown>) => ipcRenderer.invoke('studio:set-feed-ranking', config),
  getMemoryStats: () => ipcRenderer.invoke('studio:memory-stats'),
  searchMemory: (opts?: Record<string, unknown>) => ipcRenderer.invoke('studio:memory-search', opts),
  recallMemoryContext: (opts?: { topic?: string; person?: string; maxItems?: number }) =>
    ipcRenderer.invoke('studio:memory-recall', opts),
  listMemoryNotes: (opts?: Record<string, unknown>) => ipcRenderer.invoke('studio:memory-notes-list', opts),
  createMemoryNote: (input: Record<string, unknown>) => ipcRenderer.invoke('studio:memory-notes-create', input),
  updateMemoryNote: (id: string, updates: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:memory-notes-update', id, updates),
  deleteMemoryNote: (id: string) => ipcRenderer.invoke('studio:memory-notes-delete', id),
  promoteMemoryNote: (id: string) => ipcRenderer.invoke('studio:memory-notes-promote', id),
  // Toolsmith (Sandboxed QuickJS-WASM user tools & static subpages)
  listUserTools: () => ipcRenderer.invoke('studio:tools-list'),
  saveUserTool: (input: Record<string, unknown>) => ipcRenderer.invoke('studio:tools-save', input),
  deleteUserTool: (toolId: string) => ipcRenderer.invoke('studio:tools-delete', toolId),
  runUserTool: (opts: Record<string, unknown>) => ipcRenderer.invoke('studio:tools-run', opts),
  listToolPages: () => ipcRenderer.invoke('studio:tool-pages-list'),
  deleteToolPage: (slug: string) => ipcRenderer.invoke('studio:tool-pages-delete', slug),
  // Local LLM Agent Bridge (Ollama / LM Studio / OpenAI-compatible)
  getLocalLlmConfig: () => ipcRenderer.invoke('studio:local-llm-get-config'),
  saveLocalLlmConfig: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:local-llm-save-config', patch),
  probeLocalLlmProviders: () => ipcRenderer.invoke('studio:local-llm-probe'),
  listLocalLlmModels: (opts?: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:local-llm-models', opts),
  chatLocalLlm: (opts: Record<string, unknown>) => ipcRenderer.invoke('studio:local-llm-chat', opts),
  generateToolWithLocalLlm: (prompt: string) =>
    ipcRenderer.invoke('studio:local-llm-generate-tool', prompt),
  // Mobile Companion Phase 2 (E2EE Hub PWA Pairing & Sync)
  listPairedMobileDevices: () => ipcRenderer.invoke('studio:mobile-devices-list'),
  pairMobileDevice: (opts: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:mobile-device-pair', opts),
  revokeMobileDevice: (deviceId: string) =>
    ipcRenderer.invoke('studio:mobile-device-revoke', deviceId),
  syncMobileBridgeNow: () => ipcRenderer.invoke('studio:mobile-sync-now'),
  listDraftAnnotations: (opts?: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:steering-annotations-list', opts),
  saveDraftAnnotationsBatch: (input: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:steering-annotations-save-batch', input),
  listSteeringRules: (opts?: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:steering-rules-list', opts),
  createSteeringRule: (input: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:steering-rules-create', input),
  updateSteeringRule: (id: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:steering-rules-update', id, patch),
  deleteSteeringRule: (id: string) =>
    ipcRenderer.invoke('studio:steering-rules-delete', id),
  applyGuildPreset: (input: Record<string, unknown>) =>
    ipcRenderer.invoke('studio:apply-guild-preset', input),
  getSocialRecoveryState: () => ipcRenderer.invoke('studio:recovery-get-state'),
  setSocialRecoveryPolicy: (threshold: number, guardianSiteUrls: string[]) =>
    ipcRenderer.invoke('studio:recovery-set-policy', threshold, guardianSiteUrls),
  clearSocialRecoveryPolicy: () => ipcRenderer.invoke('studio:recovery-clear-policy'),
  createSocialRecoveryRequest: (oldPublicKeyPem: string) =>
    ipcRenderer.invoke('studio:recovery-create-request', oldPublicKeyPem),
  coSignFriendRecoveryRequest: (requestObj: unknown) =>
    ipcRenderer.invoke('studio:recovery-cosign', requestObj),
  applySocialRecoveryCertificate: (certObj: unknown) =>
    ipcRenderer.invoke('studio:recovery-apply-cert', certObj),
  // Phase E1: Client-Side Bluesky (ATProto) Federation
  getBlueskyFederationState: () => ipcRenderer.invoke('studio:fed-bluesky-get'),
  saveBlueskyFederationSettings: (patch: unknown, options?: { allowPlaintext?: boolean }) =>
    ipcRenderer.invoke('studio:fed-bluesky-save', patch, options),
  clearBlueskyFederationSettings: () => ipcRenderer.invoke('studio:fed-bluesky-clear'),
  testBlueskyConnection: (override?: { handle?: string; pdsUrl?: string; appPassword?: string }) =>
    ipcRenderer.invoke('studio:fed-bluesky-test', override),
  crossPostItemToBluesky: (itemId: string) =>
    ipcRenderer.invoke('studio:fed-bluesky-crosspost', itemId),
  pullBlueskyReplies: (itemId?: string) =>
    ipcRenderer.invoke('studio:fed-bluesky-pull-replies', itemId),
  replyToBlueskyPost: (params: {
    itemId: string;
    text: string;
    rootUri: string;
    rootCid: string;
    parentUri: string;
    parentCid: string;
  }) => ipcRenderer.invoke('studio:fed-bluesky-reply', params),
  // Phase E2: Client-Side ActivityPub / Fediverse Federation
  getActivityPubState: () => ipcRenderer.invoke('studio:fed-ap-get'),
  saveActivityPubSettings: (patch: unknown) => ipcRenderer.invoke('studio:fed-ap-save', patch),
  clearActivityPubSettings: () => ipcRenderer.invoke('studio:fed-ap-clear'),
  registerActivityPubMailbox: (params: { mailboxHubUrl: string; handle: string }) =>
    ipcRenderer.invoke('studio:fed-ap-register-mailbox', params),
  pullActivityPubMailbox: () => ipcRenderer.invoke('studio:fed-ap-pull-mailbox'),
  crossPostItemToActivityPub: (itemId: string) => ipcRenderer.invoke('studio:fed-ap-crosspost', itemId),
  replyToActivityPubNote: (params: { itemId: string; text: string; inReplyTo: string; targetInboxUrl?: string }) =>
    ipcRenderer.invoke('studio:fed-ap-reply', params),
  compactDatabase: () => ipcRenderer.invoke('studio:data-compact-db'),
  checkDatabaseIntegrity: () => ipcRenderer.invoke('studio:data-check-integrity'),
  cleanUnusedMedia: () => ipcRenderer.invoke('studio:data-clean-unused-media'),
  revealDataPath: (targetPath: string) => ipcRenderer.invoke('studio:data-reveal-path', targetPath),
  setAppTheme: (theme: 'dark' | 'light' | 'system') => ipcRenderer.invoke('studio:set-app-theme', theme),
  onDataBackupCompleted: (callback: (result: unknown) => void) => {
    const listener = (_event: unknown, result: unknown) => callback(result);
    ipcRenderer.on('studio:data-backup-completed', listener);
    return () => ipcRenderer.removeListener('studio:data-backup-completed', listener);
  },
});

