import * as crypto from 'crypto';
import { canonicalBlockSiteKey, type StudioDatabase, type PairedMobileDeviceRecord } from '../db/database';
import { normalizeSiteUrl, siteUrlToDidWeb } from '../../src/shared/schema';

export interface MobileBridgeAesEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  iv: string; // base64
  tag: string; // base64
  ct: string; // base64
}

export interface MobilePairingResult {
  device: PairedMobileDeviceRecord;
  /** URL containing `#pair=<base64url>` fragment (never sent to Hub server over HTTP). */
  pairingUrl: string;
  /** 6-digit visual confirmation code. */
  pairingPin: string;
}

export interface MobileCommandPayload {
  action: 'create_post' | 'set_now' | 'interact' | 'mark_viewed' | 'add_friend';
  title?: string;
  commentary?: string;
  tags?: string[];
  audience?: 'public' | 'friends';
  nowText?: string;
  interactionKind?: 'like' | 'share' | 'comment';
  targetUrl?: string;
  canonicalUrl?: string;
  viewed?: boolean;
  siteUrl?: string;
  displayName?: string;
  visibility?: 'public' | 'private';
  createdAt?: string;
}

export interface MobileSyncSummary {
  hubUrl: string;
  snapshotPushed: boolean;
  snapshotVersion?: number;
  commandsProcessed: number;
  commandsRejected: number;
  autoPublishTriggered: boolean;
  errors: string[];
}

const ALLOWED_MOBILE_ACTIONS = new Set(['create_post', 'set_now', 'interact', 'mark_viewed', 'add_friend']);

type FetchFn = typeof fetch;

/** Encrypts a JSON object using AES-256-GCM (WebCrypto-compatible 12-byte IV + 16-byte tag). */
export function encryptMobilePayload(data: unknown, bridgeKeyBase64: string): string {
  const key = Buffer.from(bridgeKeyBase64, 'base64');
  if (key.length !== 32) {
    throw new Error('Bridge key must be 32 bytes (256-bit AES-GCM).');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(data), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  const env: MobileBridgeAesEnvelope = {
    v: 1,
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: encrypted.toString('base64'),
  };
  return JSON.stringify(env);
}

/** Decrypts a WebCrypto-compatible AES-256-GCM envelope produced by the Mobile PWA or Desktop. */
export function decryptMobilePayload<T = unknown>(encryptedJson: string, bridgeKeyBase64: string): T {
  const key = Buffer.from(bridgeKeyBase64, 'base64');
  if (key.length !== 32) {
    throw new Error('Bridge key must be 32 bytes.');
  }
  const env = JSON.parse(encryptedJson) as MobileBridgeAesEnvelope;
  if (!env || env.v !== 1 || env.alg !== 'AES-256-GCM' || !env.iv || !env.tag || !env.ct) {
    throw new Error('Invalid E2EE mobile bridge envelope.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(env.ct, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(plain.toString('utf8')) as T;
}

function normalizeHubUrl(raw: string): string {
  const clean = String(raw || '').trim().replace(/\/+$/, '');
  const parsed = new URL(clean);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Hub URL must use https:// or http://.');
  }
  return clean;
}

/**
 * Pairs a new mobile PWA device with Desktop Studio via a Webring Hub's `mobile-bridge` extension:
 * 1. Generates a revocable Ed25519 device keypair + 256-bit AES-GCM bridge key.
 * 2. Registers the device's public key on the Hub (signed by Desktop's master Ed25519 key).
 * 3. Returns a `#pair=<base64url>` QR URL whose fragment stays strictly client-side on the phone.
 */
export async function pairMobileDevice(
  db: StudioDatabase,
  opts: {
    hubUrl: string;
    deviceLabel?: string;
    allowAutoPublish?: boolean;
    fetchImpl?: FetchFn;
  }
): Promise<MobilePairingResult> {
  const hubUrl = normalizeHubUrl(opts.hubUrl);
  const fetchFn = opts.fetchImpl || fetch;
  const deviceLabel = String(opts.deviceLabel || 'My Phone').trim().slice(0, 120) || 'My Phone';
  const allowAutoPublish = opts.allowAutoPublish !== false;

  const deviceId = `mob-${crypto.randomBytes(6).toString('hex')}`;
  const deviceKeys = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
  });
  const devicePublicKeyPem = deviceKeys.publicKey.trim();
  const devicePrivateKeyPkcs8Base64 = (deviceKeys.privateKey as Buffer).toString('base64');

  // Reuse an existing active bridge key for this Hub if one exists so all paired phones can decrypt the same snapshot
  const existingActive = db
    .listPairedMobileDevices()
    .find((d) => d.status === 'active' && d.hubUrl === hubUrl);
  const existingKey = existingActive
    ? db.getPairedMobileDevice(existingActive.deviceId, { includeBridgeKey: true })?.bridgeKeyBase64
    : undefined;
  const bridgeKeyBase64 = existingKey || crypto.randomBytes(32).toString('base64');

  const profile = db.getProfile();
  const ownerSiteUrl = normalizeSiteUrl(profile.siteUrl);
  const ownerDid = siteUrlToDidWeb(ownerSiteUrl);
  const timestamp = new Date().toISOString();

  const signable = {
    action: 'mobile-bridge:register-device',
    ownerDid,
    ownerSiteUrl,
    deviceId,
    devicePublicKeyPem,
    deviceLabel,
    allowAutoPublish,
    timestamp,
  };
  const { signature, publicKeyPem: ownerPublicKeyPem } = db.signCanonicalPayload(signable);

  const res = await fetchFn(`${hubUrl}/api/ext/mobile-bridge/v1/device/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ownerDid,
      ownerSiteUrl,
      ownerPublicKeyPem,
      deviceId,
      devicePublicKeyPem,
      deviceLabel,
      allowAutoPublish,
      timestamp,
      signature,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Hub rejected mobile pairing (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }

  const device = db.savePairedMobileDevice({
    deviceId,
    hubUrl,
    deviceLabel,
    devicePublicKeyPem,
    bridgeKeyBase64,
    allowAutoPublish,
  });

  const pairingPin = String(crypto.randomInt(100000, 999999));
  const pairingPayload = {
    v: 1,
    hubUrl,
    ownerDid,
    ownerSiteUrl,
    displayName: profile.displayName,
    deviceId,
    deviceLabel,
    devicePrivateKeyPkcs8: devicePrivateKeyPkcs8Base64,
    bridgeKey: bridgeKeyBase64,
    allowAutoPublish,
    pin: pairingPin,
  };
  const encodedFragment = Buffer.from(JSON.stringify(pairingPayload), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

  return {
    device,
    pairingUrl: `${hubUrl}/app/#pair=${encodedFragment}`,
    pairingPin,
  };
}

/** Revokes a paired mobile device on both the Hub and local SQLite. */
export async function revokeMobileDevice(
  db: StudioDatabase,
  deviceId: string,
  opts: { fetchImpl?: FetchFn } = {}
): Promise<boolean> {
  const existing = db.getPairedMobileDevice(deviceId);
  if (!existing) return false;
  const fetchFn = opts.fetchImpl || fetch;

  const profile = db.getProfile();
  const ownerDid = siteUrlToDidWeb(normalizeSiteUrl(profile.siteUrl));
  const timestamp = new Date().toISOString();
  const signable = {
    action: 'mobile-bridge:revoke-device',
    ownerDid,
    deviceId: existing.deviceId,
    timestamp,
  };
  const { signature } = db.signCanonicalPayload(signable);

  try {
    await fetchFn(`${existing.hubUrl}/api/ext/mobile-bridge/v1/device/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerDid, deviceId: existing.deviceId, timestamp, signature }),
    });
  } catch {
    // Still revoke locally even if Hub is temporarily unreachable
  }

  return db.revokePairedMobileDeviceLocal(existing.deviceId);
}

/**
 * Builds a compact, E2EE Feed Snapshot (profile + curated feed + own recent posts)
 * and pushes it to the Hub's `mobile-bridge` extension.
 */
export async function pushMobileFeedSnapshot(
  db: StudioDatabase,
  hubUrl: string,
  bridgeKeyBase64: string,
  opts: { fetchImpl?: FetchFn } = {}
): Promise<{ snapshotVersion: number }> {
  const fetchFn = opts.fetchImpl || fetch;
  const profile = db.getProfile();
  const ownerSiteUrl = normalizeSiteUrl(profile.siteUrl);
  const ownerDid = siteUrlToDidWeb(ownerSiteUrl);
  const curated = db.getCuratedNetworkFeed();
  const viewed = new Set(db.getViewedFeedUrls());

  const allItems = db.getItems();
  const likedUrls = Array.from(
    new Set(
      allItems
        .filter((i) => i.type === 'like' && typeof i.targetUrl === 'string' && i.targetUrl.trim() !== '')
        .map((i) => i.targetUrl!.trim())
    )
  ).slice(0, 500);

  const blockedSiteKeys = new Set(
    db
      .getModeration()
      .filter((m) => m.action === 'block')
      .map((m) => canonicalBlockSiteKey(m.siteUrl))
  );

  const friends = db
    .getFriends()
    .filter((f) => !blockedSiteKeys.has(canonicalBlockSiteKey(f.siteUrl)))
    .sort((a, b) => {
      const aMutual = a.connectionState === 'friend' ? 0 : 1;
      const bMutual = b.connectionState === 'friend' ? 0 : 1;
      if (aMutual !== bMutual) return aMutual - bMutual;
      return (a.displayName || a.siteUrl).localeCompare(b.displayName || b.siteUrl);
    })
    .slice(0, 150)
    .map((f) => ({
      id: f.id,
      displayName: f.displayName || f.handle || f.siteUrl,
      handle: f.handle || '',
      siteUrl: f.siteUrl,
      bio: (f.bio || '').slice(0, 180),
      connectionState: f.connectionState,
      visibility: f.visibility,
      isAgent: Boolean(f.isAgent),
    }));

  const rawAvatar = (profile.avatarUrl || '').trim();
  const resolvedAvatarUrl =
    /^https?:\/\//i.test(rawAvatar)
      ? rawAvatar
      : rawAvatar && !rawAvatar.startsWith('data:') && !rawAvatar.startsWith('file:')
        ? `${ownerSiteUrl.replace(/\/+$/, '')}/${rawAvatar.replace(/^\/+/, '')}`
        : '';

  const customLinks = Array.isArray(profile.customLinks)
    ? profile.customLinks
        .filter((l) => l && typeof l.url === 'string' && /^https?:\/\//i.test(l.url.trim()))
        .slice(0, 8)
        .map((l) => ({ label: String(l.label || l.url).slice(0, 60), url: l.url.trim() }))
    : [];

  const snapshot = {
    v: 1,
    generatedAt: new Date().toISOString(),
    profile: {
      displayName: profile.displayName,
      handle: profile.handle,
      tagline: (profile.tagline || '').slice(0, 160),
      bio: (profile.bio || '').slice(0, 600),
      location: (profile.location || '').slice(0, 120),
      avatarUrl: resolvedAvatarUrl,
      siteUrl: ownerSiteUrl,
      did: ownerDid,
      now: profile.now || null,
      links: customLinks,
      lastPublishedAt: profile.publishSettings?.lastDeployedTarget?.publishedAt || null,
    },
    friends,
    likedUrls,
    feed: curated.entries.slice(0, 80).map((e) => ({
      id: e.id,
      friendName: e.friendName,
      friendSiteUrl: e.friendSiteUrl,
      entryType: e.entryType,
      title: e.title,
      commentary: e.commentary.slice(0, 1200),
      canonicalUrl: e.canonicalUrl,
      targetUrl: e.targetUrl,
      tags: e.tags || [],
      createdAt: e.createdAt,
      audience: e.audience || 'public',
      verified: Boolean(e.verifiedSignature),
      viewed: viewed.has(e.canonicalUrl),
    })),
    ownRecentPosts: allItems
      .slice(0, 20)
      .map((i) => ({
        id: i.id,
        type: i.type,
        title: i.title,
        commentary: i.commentary.slice(0, 600),
        audience: i.audience || 'public',
        tags: i.tags || [],
        createdAt: i.createdAt,
      })),
  };

  const encryptedPayload = encryptMobilePayload(snapshot, bridgeKeyBase64);
  const payloadSha256 = crypto.createHash('sha256').update(encryptedPayload, 'utf8').digest('hex');
  const timestamp = new Date().toISOString();
  const signable = {
    action: 'mobile-bridge:push-snapshot',
    ownerDid,
    payloadSha256,
    timestamp,
  };
  const { signature } = db.signCanonicalPayload(signable);

  const res = await fetchFn(`${normalizeHubUrl(hubUrl)}/api/ext/mobile-bridge/v1/snapshot/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ownerDid, encryptedPayload, timestamp, signature }),
  });
  if (!res.ok) {
    throw new Error(`Snapshot push failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { snapshotVersion?: number };
  return { snapshotVersion: Number(data.snapshotVersion || 1) };
}

/**
 * Pulls queued E2EE mobile commands from a Hub, decrypts and validates them against the strict
 * allowlist, executes them locally in SQLite, acknowledges processed IDs, pushes a fresh E2EE
 * feed snapshot, and invokes `onAutoPublish` if any publishable command came from an auto-publish device.
 */
export async function syncMobileBridgeForHub(
  db: StudioDatabase,
  hubUrl: string,
  opts: {
    fetchImpl?: FetchFn;
    onAutoPublish?: () => Promise<void> | void;
    onFriendAdded?: (friendId: string, siteUrl: string) => Promise<void> | void;
  } = {}
): Promise<MobileSyncSummary> {
  const cleanHub = normalizeHubUrl(hubUrl);
  const fetchFn = opts.fetchImpl || fetch;
  const activeDevices = db
    .listPairedMobileDevices()
    .filter((d) => d.status === 'active' && d.hubUrl === cleanHub);

  const summary: MobileSyncSummary = {
    hubUrl: cleanHub,
    snapshotPushed: false,
    commandsProcessed: 0,
    commandsRejected: 0,
    autoPublishTriggered: false,
    errors: [],
  };

  if (activeDevices.length === 0) return summary;

  const profile = db.getProfile();
  const ownerDid = siteUrlToDidWeb(normalizeSiteUrl(profile.siteUrl));
  const timestamp = new Date().toISOString();

  // 1. Pull pending encrypted commands
  const pullSignable = {
    action: 'mobile-bridge:pull-commands',
    ownerDid,
    timestamp,
  };
  const { signature: pullSig } = db.signCanonicalPayload(pullSignable);

  const pullRes = await fetchFn(`${cleanHub}/api/ext/mobile-bridge/v1/commands/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ownerDid, timestamp, signature: pullSig }),
  });

  const ackIds: number[] = [];
  let shouldAutoPublish = false;

  if (pullRes.ok) {
    const pulled = (await pullRes.json()) as {
      commands?: Array<{
        id: number;
        deviceId: string;
        allowAutoPublish?: boolean;
        encryptedCommand: string;
      }>;
    };
    for (const row of pulled.commands || []) {
      const localDev = db.getPairedMobileDevice(row.deviceId, { includeBridgeKey: true });
      if (!localDev || localDev.status !== 'active' || !localDev.bridgeKeyBase64) {
        summary.commandsRejected++;
        continue;
      }
      try {
        const cmd = decryptMobilePayload<MobileCommandPayload>(
          row.encryptedCommand,
          localDev.bridgeKeyBase64
        );
        if (!cmd || !ALLOWED_MOBILE_ACTIONS.has(cmd.action)) {
          summary.commandsRejected++;
          ackIds.push(row.id);
          continue;
        }

        if (cmd.action === 'create_post') {
          const commentary = String(cmd.commentary || '').trim();
          const title = String(cmd.title || '').trim() || commentary.split('\n')[0].slice(0, 80);
          if (commentary || title) {
            db.createItem({
              type: 'post',
              title: title || 'Mobile Update',
              commentary,
              tags: Array.isArray(cmd.tags) ? cmd.tags.map(String).slice(0, 12) : [],
              audience: cmd.audience === 'friends' ? 'friends' : 'public',
            });
            if (localDev.allowAutoPublish) shouldAutoPublish = true;
          }
        } else if (cmd.action === 'set_now') {
          const text = String(cmd.nowText || '').trim().slice(0, 140);
          db.updateProfile({
            now: text ? { text, updatedAt: new Date().toISOString() } : null,
          });
          if (localDev.allowAutoPublish) shouldAutoPublish = true;
        } else if (cmd.action === 'interact') {
          const kind = cmd.interactionKind;
          const targetUrl = String(cmd.targetUrl || '').trim();
          if ((kind === 'like' || kind === 'share' || kind === 'comment') && targetUrl) {
            db.createItem({
              type: kind,
              title: String(cmd.title || `${kind} from mobile`).slice(0, 160),
              targetUrl,
              commentary: String(cmd.commentary || '').trim(),
            });
            if (localDev.allowAutoPublish) shouldAutoPublish = true;
          }
        } else if (cmd.action === 'mark_viewed') {
          const url = String(cmd.canonicalUrl || '').trim();
          if (url) db.setFeedItemViewed(url, cmd.viewed !== false);
        } else if (cmd.action === 'add_friend') {
          const rawSite = String(cmd.siteUrl || cmd.targetUrl || '').trim();
          let parsedSite: URL | null = null;
          try {
            const u = new URL(rawSite);
            if (u.protocol === 'https:' || u.protocol === 'http:') parsedSite = u;
          } catch {
            parsedSite = null;
          }
          if (!parsedSite) {
            summary.commandsRejected++;
            ackIds.push(row.id);
            continue;
          }
          const cleanSiteUrl = normalizeSiteUrl(parsedSite.href);
          const visibility = cmd.visibility === 'private' ? 'private' : 'public';
          const displayName = String(cmd.displayName || cmd.title || parsedSite.hostname).trim().slice(0, 120);
          const added = db.addOrUpdateFriend({
            siteUrl: cleanSiteUrl,
            displayName: displayName || parsedSite.hostname,
            visibility,
          });
          if (opts.onFriendAdded) {
            try {
              await opts.onFriendAdded(added.id, cleanSiteUrl);
            } catch {
              // Non-fatal: friend is still added; next scheduled crawl will fetch manifest
            }
          }
          if (visibility === 'public' && localDev.allowAutoPublish) {
            shouldAutoPublish = true;
          }
        }

        summary.commandsProcessed++;
        ackIds.push(row.id);
        db.touchPairedMobileDeviceSync(localDev.deviceId);
      } catch (err) {
        summary.commandsRejected++;
        summary.errors.push(err instanceof Error ? err.message : String(err));
        ackIds.push(row.id);
      }
    }
  } else {
    summary.errors.push(`Pull commands failed (HTTP ${pullRes.status})`);
  }

  // 2. Acknowledge processed/rejected command IDs
  if (ackIds.length > 0) {
    const ackTs = new Date().toISOString();
    const ackSignable = {
      action: 'mobile-bridge:ack-commands',
      ownerDid,
      ids: ackIds,
      timestamp: ackTs,
    };
    const { signature: ackSig } = db.signCanonicalPayload(ackSignable);
    await fetchFn(`${cleanHub}/api/ext/mobile-bridge/v1/commands/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerDid, ids: ackIds, timestamp: ackTs, signature: ackSig }),
    }).catch(() => {});
  }

  // 3. Push fresh E2EE snapshot using the active hub's shared bridge key
  const primaryDev = db.getPairedMobileDevice(activeDevices[0].deviceId, { includeBridgeKey: true });
  if (primaryDev?.bridgeKeyBase64) {
    try {
      const snap = await pushMobileFeedSnapshot(db, cleanHub, primaryDev.bridgeKeyBase64, { fetchImpl: fetchFn });
      summary.snapshotPushed = true;
      summary.snapshotVersion = snap.snapshotVersion;
    } catch (err) {
      summary.errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  // 4. Trigger auto-publish if an auto-publish-enabled paired device queued public/friends changes
  if (shouldAutoPublish && opts.onAutoPublish) {
    await opts.onAutoPublish();
    summary.autoPublishTriggered = true;
  }

  return summary;
}

/**
 * Syncs all active paired mobile bridges for a persona (drains queued E2EE commands,
 * pushes fresh E2EE feed snapshots, and invokes `onAutoPublish` if any publishable
 * command came from an auto-publish device). Fast no-op when no devices are paired.
 */
export async function syncAllMobileBridges(
  db: StudioDatabase,
  opts: {
    fetchImpl?: FetchFn;
    onAutoPublish?: () => Promise<void> | void;
    onFriendAdded?: (friendId: string, siteUrl: string) => Promise<void> | void;
  } = {}
): Promise<MobileSyncSummary[]> {
  const hubs = Array.from(
    new Set(
      db
        .listPairedMobileDevices()
        .filter((d) => d.status === 'active')
        .map((d) => d.hubUrl)
    )
  );
  if (hubs.length === 0) return [];
  const results: MobileSyncSummary[] = [];
  for (const hubUrl of hubs) {
    const summary = await syncMobileBridgeForHub(db, hubUrl, opts);
    results.push(summary);
  }
  return results;
}
