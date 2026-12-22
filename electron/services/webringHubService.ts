import { WebringHubExtensionInfo, WebringHubRecord, StudioDatabase } from '../db/database';
import { requireUsableProxy } from '../security/proxyAgent';
import {
  canonicalizeJson,
  isPlaceholderSiteUrl,
  isUrlWithinSite,
  normalizeSiteUrl,
  siteUrlToDidWeb,
} from '../../src/shared/schema';
import { privatePeersAllowed } from '../security/networkGuard';
import { defaultJsonFetcher, JsonFetcher, PublicJsonResponse, requestPublicJson } from './ringCrawler';
import { emitWebhookPings } from '../sync/webhookPing';
import * as crypto from 'crypto';

/**
 * Optional Webring Hubs (see `docs/architecture/webring-hub.md`).
 *
 * A hub is a third-party server that indexes published Webring sites, the way a search
 * engine would. Studio talks to it as a client from the engine only; the published site never
 * depends on it. The rules:
 *
 * - **Hints, not truth.** Search results are shown and discarded. Nothing from a hub is
 *   stored, verified on its say-so, or published. Adding a result as a friend goes through the
 *   normal add → crawl → verify → pin path against the site itself.
 * - **Opt-in per persona.** Listing a site tells the hub it exists, so it's a publishing
 *   decision: off until the user turns it on, per hub.
 * - **Ping, don't push.** After a publish Studio only asks the hub to re-read the site
 *   (once the live site shows the new publish). The hub still fetches and verifies the
 *   signed static files itself; Studio never uploads content.
 * - Requests use the persona's proxy and the crawler's private-network guard.
 */

export const MAX_WEBRING_HUBS = 250;
/** A ping waiting for the live site to show a publish is dropped after this long. */
export const WEBRING_HUB_PING_MAX_WAIT_MS = 24 * 60 * 60 * 1000;
const MAX_RESULTS = 50;
/** `/api/info` (title and extensions) is re-read when older than this. */
export const WEBRING_HUB_INFO_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_EXTENSIONS = 50;

/**
 * Webring Hub extensions Studio has a built-in client for, by id and API version. Studio never runs
 * extension code; anything not listed here is shown as a name only and otherwise ignored.
 */
export const KNOWN_WEBRING_HUB_EXTENSIONS: Record<string, number> = {
  'key-witness': 1,
  'webhook-sync': 1,
  webring: 1,
  library: 1,
};

export type WebringHubRequester = (
  url: string,
  init: { method: 'GET' | 'POST'; body?: unknown; headers?: Record<string, string>; timeoutMs?: number }
) => Promise<PublicJsonResponse>;

export interface CommunityInfoLookup {
  url: string;
  title: string;
  description: string;
  bannerUrl: string;
  memberCount: number;
  hubCount: number;
  joinPolicy: 'approval' | 'open';
  publicDirectory: boolean;
  publicSearch: boolean;
  extensions: WebringHubExtensionInfo[];
}

export interface CommunityMemberEntry {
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

export interface WebringHubServiceDeps {
  request?: WebringHubRequester;
  /** Reads the persona's own live manifest (to tell when a publish is online). */
  fetchJson?: JsonFetcher;
  now?: () => Date;
}

export interface WebringHubSearchResult {
  siteUrl: string;
  did: string;
  displayName: string;
  handle: string;
  tagline: string;
  /** Only an https image on the entry's own site, otherwise empty. */
  avatarUrl: string;
  interests: string[];
  verifiedAt: string;
  /** How this site relates to the persona. Blocked sites are never returned. */
  relation: 'self' | 'friend' | 'muted' | 'none';
}

export interface WebringHubSearchResponse {
  webringHubUrl: string;
  total: number;
  results: WebringHubSearchResult[];
}

export interface WebringHubKeyCheckResult {
  webringHubUrl: string;
  title: string;
  /**
   * - `match`: the hub's current key for the site is the key Studio pinned.
   * - `mismatch`: the hub currently has a different key.
   * - `not-listed`: the hub doesn't list the site.
   * - `error`: the hub couldn't be asked.
   */
  result: 'match' | 'mismatch' | 'not-listed' | 'error';
  /** When the hub first saw its current key. */
  since?: string;
  /** The hub has, at some point, seen and accepted the key Studio pinned. */
  pinnedKeySeen?: boolean;
  /** How the hub accepted its current key: `rotated` means a signed rotation certificate. */
  currentOutcome?: string;
  /** Keys the hub saw and refused for this site (no rotation certificate). */
  rejectedKeys?: number;
  message?: string;
}

export interface WebringHubKeyCheck {
  siteUrl: string;
  did: string;
  /** Fingerprint of the key Studio pinned (SHA-256 over SPKI DER, hex). */
  pinnedFingerprint: string;
  /** Hubs with the key-witness extension. Others are never asked. */
  results: WebringHubKeyCheckResult[];
}

export interface WebringHubPingResult {
  url: string;
  outcome: 'pinged' | 'waiting' | 'dropped' | 'not-listed' | 'key-changed' | 'error';
  message?: string;
}

export interface HubAuthChallengeRequest {
  hubUrl: string;
  challengeId: string;
  nonce: string;
  requestedExt?: string;
}

/**
 * Parses and validates a `webring://hub-auth?hub=...&challenge=...&nonce=...(&ext=...)` deep link.
 * Returns null if the URI is malformed, missing fields, or targets a disallowed URL.
 */
export function parseHubAuthUri(rawUri: string): HubAuthChallengeRequest | null {
  try {
    const parsed = new URL(String(rawUri || '').trim());
    if (parsed.protocol !== 'webring:') return null;
    const host = (parsed.hostname || parsed.pathname.replace(/^\/+/, '')).toLowerCase();
    if (host !== 'hub-auth') return null;

    const rawHub = parsed.searchParams.get('hub') || '';
    const challengeId = (parsed.searchParams.get('challenge') || '').trim();
    const nonce = (parsed.searchParams.get('nonce') || '').trim();
    const rawExt = (parsed.searchParams.get('ext') || '').trim();

    const hubUrl = normalizeWebringHubUrl(rawHub);
    if (!/^[a-f0-9]{16,64}$/i.test(challengeId) || !/^[a-f0-9]{16,64}$/i.test(nonce)) {
      return null;
    }
    const requestedExt = rawExt && /^[a-z][a-z0-9-]{1,40}$/.test(rawExt) ? rawExt : undefined;
    return { hubUrl, challengeId, nonce, requestedExt };
  } catch {
    return null;
  }
}

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function errorMessage(res: PublicJsonResponse, fallback: string): string {
  const body = res.json as { message?: unknown; error?: unknown } | undefined;
  const message = body && typeof body.message === 'string' ? body.message.slice(0, 300) : '';
  return message || `${fallback} (HTTP ${res.status})`;
}

function errorCode(res: PublicJsonResponse): string {
  const body = res.json as { error?: unknown } | undefined;
  return body && typeof body.error === 'string' ? body.error : '';
}

/**
 * A hub address as stored: http(s), no query or fragment, no trailing slash. Only https,
 * unless private peers are allowed for development.
 */
export function normalizeWebringHubUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Enter the Webring Hub address, such as https://hub.example.');
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error(`"${trimmed}" isn't a web address.`);
  }
  const allowHttp = privatePeersAllowed() && parsed.protocol === 'http:';
  if (parsed.protocol !== 'https:' && !allowHttp) {
    throw new Error('Webring Hub addresses must use https://.');
  }
  if (parsed.username || parsed.password) throw new Error("Webring Hub addresses can't include a user name or password.");
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

/**
 * SHA-256 (hex) over the key's SPKI DER bytes. Matches the hub's `Verify::spkiFingerprint`.
 */
export function publicKeyFingerprint(publicKeyPem: string): string {
  const der = crypto.createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex');
}

/** The extensions a hub lists in `/api/info`, cleaned up. */
export function parseWebringHubExtensions(info: unknown): WebringHubExtensionInfo[] {
  const raw = (info as { extensions?: unknown } | undefined)?.extensions;
  if (!Array.isArray(raw)) return [];
  const out: WebringHubExtensionInfo[] = [];
  for (const item of raw.slice(0, MAX_EXTENSIONS)) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const id = str(e.id, 41);
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(id)) continue;
    const apiVersion = typeof e.apiVersion === 'number' && Number.isInteger(e.apiVersion) ? e.apiVersion : 0;
    out.push({ id, version: str(e.version, 40), apiVersion });
  }
  return out;
}

/** True when the hub advertises an extension Studio can talk to, at the version it knows. */
export function webringHubSupports(record: WebringHubRecord, id: string): boolean {
  const known = KNOWN_WEBRING_HUB_EXTENSIONS[id];
  return !!known && !!record.extensions?.some((e) => e.id === id && e.apiVersion === known);
}

/**
 * Signs a hub's self-service removal payload with the persona's key. Matches the
 * hub's `Verify::verifyPayloadSignature`: Ed25519 over `canonicalizeJson(payload)`,
 * base64url.
 */
export function signWebringHubPayload(payload: Record<string, unknown>, privateKeyPem: string): string {
  return crypto.sign(null, Buffer.from(canonicalizeJson(payload), 'utf8'), privateKeyPem).toString('base64url');
}

export class WebringHubService {
  private request: WebringHubRequester;
  private fetchJson: JsonFetcher;
  private now: () => Date;
  /** Short-lived member bearer sessions cached in memory only (never written to disk). */
  private memberSessions = new Map<string, { token: string; expiresAtMs: number }>();

  constructor(private db: StudioDatabase, deps: WebringHubServiceDeps = {}) {
    // Throws ProxyUnavailableError (no request is made) when the saved proxy can't be unlocked
    const proxyUrl = () => requireUsableProxy(this.db.getProxySettings());
    this.request = deps.request || ((url, init) => requestPublicJson(url, { ...init, proxyUrl: proxyUrl() }));
    this.fetchJson = deps.fetchJson || ((url) => defaultJsonFetcher(url, proxyUrl()));
    this.now = deps.now || (() => new Date());
  }

  public list(): WebringHubRecord[] {
    return this.db.getWebringHubs();
  }

  private find(url: string): WebringHubRecord {
    const normalized = normalizeWebringHubUrl(url);
    const found = this.db.getWebringHubs().find((d) => d.url === normalized);
    if (!found) throw new Error(`${normalized} isn't in your Webring Hubs.`);
    return found;
  }

  private update(url: string, changes: Partial<WebringHubRecord>): WebringHubRecord {
    const all = this.db.getWebringHubs();
    const index = all.findIndex((d) => d.url === url);
    if (index < 0) throw new Error(`${url} isn't in your Webring Hubs.`);
    const next: WebringHubRecord = { ...all[index], ...changes };
    for (const key of Object.keys(next) as Array<keyof WebringHubRecord>) {
      if (next[key] === undefined) delete next[key];
    }
    all[index] = next;
    this.db.saveWebringHubs(all);
    return next;
  }

  /** The persona's own site, or an error when it can't be listed yet. */
  private ownSite(): { siteUrl: string; did: string } {
    const profile = this.db.getProfile();
    if (isPlaceholderSiteUrl(profile.siteUrl)) {
      throw new Error('Set your site address before listing it in a Webring Hub.');
    }
    if (!profile.publishSettings.lastPublishedAt) {
      throw new Error('Publish your site first. The Webring Hub reads your published files to list you.');
    }
    const siteUrl = normalizeSiteUrl(profile.siteUrl);
    return { siteUrl, did: siteUrlToDidWeb(siteUrl) };
  }

  /** Adds a hub after checking it answers like one (`/api/info`). Doesn't list the site. */
  public async add(rawUrl: string): Promise<WebringHubRecord> {
    const url = normalizeWebringHubUrl(rawUrl);
    const existing = this.db.getWebringHubs();
    if (existing.some((d) => d.url === url)) throw new Error(`${url} is already in your Webring Hubs.`);
    if (existing.length >= MAX_WEBRING_HUBS) throw new Error(`You can keep up to ${MAX_WEBRING_HUBS} Webring Hubs.`);
    const res = await this.request(`${url}/api/info`, { method: 'GET' });
    const info = res.json as { title?: unknown } | undefined;
    if (res.status !== 200 || !info || typeof info !== 'object' || typeof info.title !== 'string') {
      throw new Error(`${url} doesn't look like a Webring Hub (no /api/info).`);
    }
    const at = this.now().toISOString();
    const record: WebringHubRecord = {
      url,
      title: str(info.title, 120) || url,
      addedAt: at,
      listMe: false,
      state: 'not-listed',
      pingEnabled: true,
      extensions: parseWebringHubExtensions(info),
      infoCheckedAt: at,
    };
    this.db.saveWebringHubs([...existing, record]);
    return record;
  }

  /** Toggles whether Studio emits a signed webhook ping to this Hub on publish. */
  public setPingEnabled(rawUrl: string, enabled: boolean): WebringHubRecord {
    const record = this.find(rawUrl);
    if (typeof this.db.setWebringHubPingEnabled === 'function') {
      return this.db.setWebringHubPingEnabled(record.url, enabled);
    }
    return this.update(record.url, { pingEnabled: enabled });
  }

  /**
   * Re-reads a hub's `/api/info` (title and extensions). Keeps the old values when the
   * hub can't be reached.
   */
  public async refreshInfo(rawUrl: string): Promise<WebringHubRecord> {
    const record = this.find(rawUrl);
    try {
      const res = await this.request(`${record.url}/api/info`, { method: 'GET' });
      const info = res.json as { title?: unknown } | undefined;
      if (res.status !== 200 || !info || typeof info !== 'object') return record;
      return this.update(record.url, {
        title: str(info.title, 120) || record.title,
        extensions: parseWebringHubExtensions(info),
        infoCheckedAt: this.now().toISOString(),
      });
    } catch {
      return record;
    }
  }

  /** Refreshes `/api/info` for hubs not checked within a day. Never throws. */
  public async refreshStaleInfo(): Promise<WebringHubRecord[]> {
    const now = this.now().getTime();
    for (const d of this.db.getWebringHubs()) {
      const checked = Date.parse(d.infoCheckedAt || '') || 0;
      if (now - checked > WEBRING_HUB_INFO_MAX_AGE_MS) await this.refreshInfo(d.url);
    }
    return this.db.getWebringHubs();
  }

  /**
   * Asks every hub with the key-witness extension which key it has for a friend's site,
   * and compares that with the key Studio pinned itself. The answers are evidence for the user:
   * never stored, and they never change the pinned key. Hubs without the extension aren't
   * asked about the site at all.
   */
  public async checkKeyWithWebringHubs(friendSiteUrl: string): Promise<WebringHubKeyCheck> {
    const siteUrl = normalizeSiteUrl(friendSiteUrl);
    const pinned = this.db.getSiteKey(siteUrl);
    if (!pinned || !pinned.publicKeyPem.trim()) {
      throw new Error(`Studio hasn't pinned a key for ${siteUrl} yet. Sync it first.`);
    }
    const did = pinned.did || siteUrlToDidWeb(siteUrl);
    const pinnedFingerprint = publicKeyFingerprint(pinned.publicKeyPem);

    await this.refreshStaleInfo();
    const witnesses = this.db.getWebringHubs().filter((d) => webringHubSupports(d, 'key-witness'));
    const results: WebringHubKeyCheckResult[] = [];
    for (const d of witnesses) {
      const base = { webringHubUrl: d.url, title: d.title };
      try {
        const res = await this.request(`${d.url}/api/ext/key-witness/v1/keys/${encodeURIComponent(did)}`, {
          method: 'GET',
        });
        if (res.status === 404) {
          results.push({ ...base, result: 'not-listed' });
          continue;
        }
        const body = res.json as
          | { did?: unknown; current?: { fingerprint?: unknown; since?: unknown }; history?: unknown }
          | undefined;
        if (res.status !== 200 || !body || body.did !== did) {
          results.push({ ...base, result: 'error', message: errorMessage(res, `${d.title} didn't answer`) });
          continue;
        }
        const current = str(body.current?.fingerprint, 64).toLowerCase();
        const history = Array.isArray(body.history) ? body.history.slice(0, 50) : [];
        const items = history
          .filter((h): h is Record<string, unknown> => !!h && typeof h === 'object')
          .map((h) => ({ fingerprint: str(h.fingerprint, 64).toLowerCase(), outcome: str(h.outcome, 30) }));
        const currentItem = [...items].reverse().find((h) => h.fingerprint === current && h.outcome !== 'rejected');
        results.push({
          ...base,
          result: current && current === pinnedFingerprint ? 'match' : 'mismatch',
          since: str(body.current?.since, 40) || undefined,
          pinnedKeySeen: items.some((h) => h.fingerprint === pinnedFingerprint && h.outcome !== 'rejected'),
          currentOutcome: currentItem?.outcome || undefined,
          rejectedKeys: new Set(items.filter((h) => h.outcome === 'rejected').map((h) => h.fingerprint)).size,
        });
      } catch (err) {
        results.push({ ...base, result: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    }
    return { siteUrl, did, pinnedFingerprint, results };
  }

  /** Forgets a hub. A listed site must be unlisted first, so a listing is never orphaned. */
  /**
   * Forgets a hub. A hub the site is listed in must be unlisted first, unless `force` is set:
   * that is for a hub that can no longer be reached (gone, or no valid certificate), where
   * unlisting can never succeed. The listing then stays on that server, if it still exists.
   */
  public remove(rawUrl: string, options: { force?: boolean } = {}): WebringHubRecord[] {
    const record = this.find(rawUrl);
    if (!options.force && (record.listMe || record.state === 'listed')) {
      throw new Error(`Your site is listed in ${record.title}. Unlist it before removing the Webring Hub.`);
    }
    this.memberSessions.delete(record.url);
    const next = this.db.getWebringHubs().filter((d) => d.url !== record.url);
    this.db.saveWebringHubs(next);
    return next;
  }

  /**
   * Searches a hub. Results are hints only: never stored, and blocked sites are dropped.
   * Entries whose did:web doesn't match their own site address are dropped too.
   */
  public async search(
    rawUrl: string,
    query: string,
    options: { limit?: number; offset?: number } = {}
  ): Promise<WebringHubSearchResponse> {
    const record = this.find(rawUrl);
    const limit = Math.min(Math.max(Math.floor(options.limit || 24), 1), MAX_RESULTS);
    const offset = Math.max(Math.floor(options.offset || 0), 0);
    const params = new URLSearchParams({ q: query.trim().slice(0, 200), limit: String(limit), offset: String(offset) });
    const res = await this.request(`${record.url}/api/entries?${params.toString()}`, { method: 'GET' });
    if (res.status !== 200) throw new Error(errorMessage(res, `${record.title} couldn't search`));
    const body = res.json as { total?: unknown; entries?: unknown } | undefined;
    const entries = Array.isArray(body?.entries) ? body!.entries.slice(0, MAX_RESULTS) : [];

    const own = normalizeSiteUrl(this.db.getProfile().siteUrl);
    const friends = new Set(this.db.getFriends().map((f) => normalizeSiteUrl(f.siteUrl)));
    const moderation = new Map(this.db.getModeration().map((m) => [normalizeSiteUrl(m.siteUrl), m.action]));

    const results: WebringHubSearchResult[] = [];
    for (const raw of entries) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as Record<string, unknown>;
      const rawSite = str(entry.siteUrl, 500);
      if (!/^https?:\/\//i.test(rawSite)) continue;
      const siteUrl = normalizeSiteUrl(rawSite);
      if (!siteUrl.startsWith('https://') && !privatePeersAllowed()) continue;
      const did = str(entry.did, 300);
      if (did !== siteUrlToDidWeb(siteUrl)) continue;
      const action = moderation.get(siteUrl);
      if (action === 'block') continue;
      const avatar = str(entry.avatarUrl, 2048);
      results.push({
        siteUrl,
        did,
        displayName: str(entry.displayName, 120) || siteUrl,
        handle: str(entry.handle, 100),
        tagline: str(entry.tagline, 400),
        avatarUrl: avatar.startsWith('https://') && isUrlWithinSite(avatar, siteUrl) ? avatar : '',
        interests: Array.isArray(entry.interests)
          ? entry.interests.filter((i): i is string => typeof i === 'string').slice(0, 20).map((i) => i.slice(0, 60))
          : [],
        verifiedAt: str(entry.verifiedAt, 40),
        relation: siteUrl === own ? 'self' : friends.has(siteUrl) ? 'friend' : action === 'mute' ? 'muted' : 'none',
      });
    }
    const total = typeof body?.total === 'number' && Number.isFinite(body.total) ? body.total : results.length;
    return { webringHubUrl: record.url, total, results };
  }

  /** Asks the hub to list the persona's published site. It crawls and verifies it itself. */
  public async listSite(rawUrl: string): Promise<WebringHubRecord> {
    const record = this.find(rawUrl);
    const { siteUrl } = this.ownSite();
    const res = await this.request(`${record.url}/api/entries`, { method: 'POST', body: { siteUrl } });
    const at = this.now().toISOString();
    if (res.status === 200 || res.status === 201) {
      return this.update(record.url, {
        listMe: true,
        state: 'listed',
        lastListedAt: at,
        lastError: undefined,
        pendingPingFor: undefined,
        pendingSince: undefined,
      });
    }
    const code = errorCode(res);
    // Modern Webring Hubs disable legacy unsigned POST /api/entries and require an Ed25519-signed
    // membership handshake via POST /api/members/join — perform it seamlessly on the user's behalf.
    if (res.status === 410 || code === 'use_signed_join') {
      return this.joinCommunity(record.url, { visibility: 'public', webringOptIn: true });
    }
    const message = errorMessage(res, `${record.title} couldn't list your site`);
    if (code === 'entry_blocked') {
      this.update(record.url, { listMe: false, state: 'blocked', lastError: message });
    } else if (code === 'key_changed') {
      this.update(record.url, { listMe: false, state: 'key-changed', lastError: message });
    }
    throw new Error(message);
  }

  /**
   * Removes the persona's listing with a request signed by the site key (the hub checks it
   * against the key it pinned). A listing the hub no longer has counts as removed.
   */
  public async unlistSite(rawUrl: string): Promise<WebringHubRecord> {
    const record = this.find(rawUrl);
    const profile = this.db.getProfile();
    const siteUrl = normalizeSiteUrl(profile.siteUrl);
    const did = siteUrlToDidWeb(siteUrl);

    const nonceRes = await this.request(`${record.url}/api/nonce`, { method: 'GET' });
    const nonce = str((nonceRes.json as { nonce?: unknown } | undefined)?.nonce, 128);
    if (nonceRes.status !== 200 || !nonce) {
      throw new Error(errorMessage(nonceRes, `${record.title} didn't hand out a removal code`));
    }
    const createdAt = this.now().toISOString();
    const hubUrl = normalizeSiteUrl(record.url);
    // The private key is used here, in the engine, and never leaves it
    const signature = signWebringHubPayload(
      { action: 'remove', siteUrl, did, hubUrl, nonce, createdAt },
      this.db.getKeys().privateKeyPem
    );
    const res = await this.request(`${record.url}/api/entries/${encodeURIComponent(did)}/remove`, {
      method: 'POST',
      body: { siteUrl, did, hubUrl, nonce, createdAt, signature },
    });
    if (res.status === 204 || res.status === 200 || res.status === 404) {
      return this.update(record.url, {
        listMe: false,
        state: 'not-listed',
        lastError: undefined,
        pendingPingFor: undefined,
        pendingSince: undefined,
      });
    }
    const message = errorMessage(res, `${record.title} didn't remove your listing`);
    this.update(record.url, { lastError: message });
    throw new Error(message);
  }

  /**
   * Signs and submits a `hub_auth` approval for a browser-initiated sign-in challenge.
   * Always called only after explicit user confirmation in the approval dialog.
   */
  public async approveAuthChallenge(
    req: HubAuthChallengeRequest,
    optInExtensions: string[] = []
  ): Promise<{ ok: boolean; did: string; hubUrl: string; optInExtensions: string[] }> {
    const hubUrl = normalizeWebringHubUrl(req.hubUrl);
    const { siteUrl } = this.ownSite();
    const did = siteUrlToDidWeb(siteUrl);
    const createdAt = this.now().toISOString();
    const normalizedOptIns = Array.from(
      new Set(optInExtensions.filter((e) => typeof e === 'string' && /^[a-z][a-z0-9-]{1,40}$/.test(e)))
    ).sort();

    const payload = {
      action: 'hub_auth',
      hubUrl: normalizeSiteUrl(hubUrl),
      did,
      siteUrl,
      nonce: req.nonce,
      challengeId: req.challengeId,
      optInExtensions: normalizedOptIns,
      createdAt,
    };
    const signature = signWebringHubPayload(payload, this.db.getKeys().privateKeyPem);
    const res = await this.request(`${hubUrl}/api/auth/verify`, {
      method: 'POST',
      body: { ...payload, signature },
    });
    if (res.status !== 200) {
      throw new Error(errorMessage(res, 'The Webring Hub refused the sign-in approval'));
    }
    return { ok: true, did, hubUrl, optInExtensions: normalizedOptIns };
  }

  /**
   * Pre-signs a one-time direct-launch handoff code so the user can open a listed Hub
   * (or one of its public extensions such as `/ext/arcade/`) already signed in.
   */
  public async createSignedLaunchUrl(
    rawUrl: string,
    targetPath = '/',
    optInExtensions: string[] = []
  ): Promise<string> {
    const record = this.find(rawUrl);
    const { siteUrl } = this.ownSite();
    const did = siteUrlToDidWeb(siteUrl);
    const safeNext =
      typeof targetPath === 'string' && targetPath.startsWith('/') && !targetPath.startsWith('//')
        ? targetPath
        : '/';

    const nonceRes = await this.request(`${record.url}/api/nonce`, { method: 'GET' });
    const nonce = str((nonceRes.json as { nonce?: unknown } | undefined)?.nonce, 128);
    if (nonceRes.status !== 200 || !nonce) {
      throw new Error(errorMessage(nonceRes, `${record.title} didn't hand out a sign-in nonce`));
    }

    const createdAt = this.now().toISOString();
    const normalizedOptIns = Array.from(
      new Set(optInExtensions.filter((e) => typeof e === 'string' && /^[a-z][a-z0-9-]{1,40}$/.test(e)))
    ).sort();
    const payload = {
      action: 'hub_auth',
      hubUrl: normalizeSiteUrl(record.url),
      did,
      siteUrl,
      nonce,
      challengeId: '',
      optInExtensions: normalizedOptIns,
      createdAt,
    };
    const signature = signWebringHubPayload(payload, this.db.getKeys().privateKeyPem);
    const res = await this.request(`${record.url}/api/auth/verify`, {
      method: 'POST',
      body: { ...payload, signature },
    });
    const body = res.json as { code?: unknown; secret?: unknown } | undefined;
    const code = str(body?.code, 128);
    const secret = str(body?.secret, 128);
    if (res.status !== 200 || !code || !secret) {
      throw new Error(errorMessage(res, `${record.title} couldn't start a signed-in session`));
    }
    const params = new URLSearchParams({ code, secret, next: safeNext });
    return `${record.url}/auth/claim?${params.toString()}`;
  }

  /**
   * Sends a stateless Ed25519-signed opt-out request for one extension on a hub,
   * revoking consent and deleting all user-specific data held by that extension.
   */
  public async optOutExtension(
    rawUrl: string,
    extensionId: string
  ): Promise<{ extensionId: string; optedIn: boolean }> {
    const record = this.find(rawUrl);
    const cleanExt = String(extensionId || '').trim();
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(cleanExt)) {
      throw new Error('Invalid extension id.');
    }
    const { siteUrl } = this.ownSite();
    const did = siteUrlToDidWeb(siteUrl);

    const nonceRes = await this.request(`${record.url}/api/nonce`, { method: 'GET' });
    const nonce = str((nonceRes.json as { nonce?: unknown } | undefined)?.nonce, 128);
    if (nonceRes.status !== 200 || !nonce) {
      throw new Error(errorMessage(nonceRes, `${record.title} didn't hand out a nonce`));
    }
    const createdAt = this.now().toISOString();
    const payload = {
      action: 'ext_opt_out',
      hubUrl: normalizeSiteUrl(record.url),
      did,
      siteUrl,
      extensionId: cleanExt,
      nonce,
      createdAt,
    };
    const signature = signWebringHubPayload(payload, this.db.getKeys().privateKeyPem);
    const res = await this.request(
      `${record.url}/api/auth/extensions/${encodeURIComponent(cleanExt)}/opt-out`,
      {
        method: 'POST',
        body: { siteUrl, did, hubUrl: payload.hubUrl, nonce, createdAt, signature },
      }
    );
    if (res.status !== 200) {
      throw new Error(errorMessage(res, `${record.title} couldn't opt out of ${cleanExt}`));
    }
    return { extensionId: cleanExt, optedIn: false };
  }

  /**
   * Called after a successful publish: every hub the site is listed in (with `pingEnabled !== false`)
   * should re-read it once the live site shows this publish.
   */
  public markPublished(manifestUpdatedAt: string | undefined): void {
    if (!manifestUpdatedAt) return;
    const at = this.now().toISOString();
    const all = this.db.getWebringHubs();
    let changed = false;
    for (const d of all) {
      if (!d.listMe || d.pingEnabled === false) continue;
      // A newer publish replaces any older one still waiting, and restarts the wait
      d.pendingPingFor = manifestUpdatedAt;
      d.pendingSince = at;
      changed = true;
    }
    if (changed) this.db.saveWebringHubs(all);
  }

  /** True when some listed, ping-enabled hub is still waiting for a ping. */
  public hasPendingPings(): boolean {
    return this.db.getWebringHubs().some((d) => d.listMe && d.pingEnabled !== false && d.pendingPingFor);
  }

  private async probeLiveManifestUpdatedAt(): Promise<string> {
    try {
      const profile = this.db.getProfile();
      if (isPlaceholderSiteUrl(profile.siteUrl)) return '';
      const siteUrl = normalizeSiteUrl(profile.siteUrl);
      const manifest = (await this.fetchJson(`${siteUrl}/api/manifest.json?check=${this.now().getTime()}`)) as
        | { updatedAt?: unknown }
        | undefined;
      return typeof manifest?.updatedAt === 'string' ? manifest.updatedAt : '';
    } catch {
      return '';
    }
  }

  /**
   * Immediately emits bounded-concurrency (`10` max, `5000ms` timeout) signed webhook pings to all
   * listed, `pingEnabled` Hubs right after a successful publish. Non-blocking: logs status codes
   * (`lastPingStatus`) without failing or rolling back the publish.
   */
  public async emitPublishPings(): Promise<WebringHubPingResult[]> {
    const targets = this.db.getWebringHubs().filter((d) => d.listMe && d.pingEnabled !== false);
    if (targets.length === 0) return [];
    const liveManifestUpdatedAt = await this.probeLiveManifestUpdatedAt();
    const outcomes = await emitWebhookPings(this.db, {
      transport: (url, init) => this.request(url, { method: init.method, body: init.body, timeoutMs: init.timeoutMs }),
      liveManifestUpdatedAt,
      now: this.now,
      maxWaitMs: WEBRING_HUB_PING_MAX_WAIT_MS,
      onlyPending: false,
    });
    return outcomes.map((o) => ({
      url: o.url,
      outcome: o.outcome === 'stale' ? 'pinged' : o.outcome === 'blocked' || o.outcome === 'skipped' ? 'error' : o.outcome,
      ...(o.message ? { message: o.message } : {}),
    }));
  }

  /**
   * Sends waiting follow-up pings: for each listed hub with a pending publish (e.g. GitHub Pages
   * CDN catching up), checks that the live manifest is at least that new, then asks the hub to
   * re-read the site via `emitWebhookPings` (bounded concurrency 10, 5000ms timeout).
   */
  public async flushPendingPings(): Promise<WebringHubPingResult[]> {
    const pending = this.db.getWebringHubs().filter((d) => d.listMe && d.pingEnabled !== false && d.pendingPingFor);
    if (pending.length === 0) return [];
    const liveManifestUpdatedAt = await this.probeLiveManifestUpdatedAt();
    const outcomes = await emitWebhookPings(this.db, {
      transport: (url, init) => this.request(url, { method: init.method, body: init.body, timeoutMs: init.timeoutMs }),
      liveManifestUpdatedAt,
      now: this.now,
      maxWaitMs: WEBRING_HUB_PING_MAX_WAIT_MS,
      onlyPending: true,
    });
    return outcomes.map((o) => ({
      url: o.url,
      outcome: o.outcome === 'stale' ? 'pinged' : o.outcome === 'blocked' || o.outcome === 'skipped' ? 'error' : o.outcome,
      ...(o.message ? { message: o.message } : {}),
    }));
  }

  // ---- Phase C4: Community Membership, Visibility, Sessions & Ring Navigation ----

  public async lookupCommunity(rawUrl: string): Promise<CommunityInfoLookup> {
    const url = normalizeWebringHubUrl(rawUrl);
    const res = await this.request(`${url}/api/info`, { method: 'GET' });
    const info = res.json as Record<string, unknown> | undefined;
    if (res.status !== 200 || !info || typeof info !== 'object' || typeof info.title !== 'string') {
      throw new Error(`${url} doesn't look like a Webring Hub (no /api/info).`);
    }
    return {
      url,
      title: str(info.title, 120) || url,
      description: str(info.description, 600),
      bannerUrl: str(info.bannerUrl, 500),
      memberCount: typeof info.memberCount === 'number' ? info.memberCount : 0,
      hubCount: typeof info.hubCount === 'number' ? info.hubCount : 0,
      joinPolicy: info.joinPolicy === 'open' ? 'open' : 'approval',
      publicDirectory: Boolean(info.publicDirectory),
      publicSearch: Boolean(info.publicSearch),
      extensions: parseWebringHubExtensions(info),
    };
  }

  private async signCommunityAction(
    hubUrl: string,
    action: string,
    extraSignedFields: Record<string, unknown> = {}
  ): Promise<Record<string, unknown>> {
    const profile = this.db.getProfile();
    const siteUrl = normalizeSiteUrl(profile.siteUrl);
    const did = siteUrlToDidWeb(siteUrl);
    const normalizedHub = normalizeSiteUrl(hubUrl);

    const nonceRes = await this.request(`${hubUrl}/api/nonce`, { method: 'GET' });
    const nonce = str((nonceRes.json as { nonce?: unknown } | undefined)?.nonce, 128);
    if (nonceRes.status !== 200 || !nonce) {
      throw new Error(errorMessage(nonceRes, `${hubUrl} did not issue a signing nonce`));
    }
    const createdAt = this.now().toISOString();
    const payload: Record<string, unknown> = {
      action,
      siteUrl,
      did,
      hubUrl: normalizedHub,
      nonce,
      createdAt,
      ...extraSignedFields,
    };
    const { publicKeyPem, privateKeyPem } = this.db.getKeys();
    const keyRotations = this.db.getKeyRotations();
    const signature = signWebringHubPayload(payload, privateKeyPem);
    return {
      ...payload,
      signature,
      ...(keyRotations.length > 0 ? { publicKeyPem, keyRotations } : {}),
    };
  }

  public async joinCommunity(
    rawUrl: string,
    opts: { visibility?: 'private' | 'members' | 'public'; webringOptIn?: boolean; message?: string } = {}
  ): Promise<WebringHubRecord> {
    const url = normalizeWebringHubUrl(rawUrl);
    let record = this.db.getWebringHubs().find((h) => h.url === url);
    const info = await this.lookupCommunity(url);
    const at = this.now().toISOString();
    if (!record) {
      record = {
        url,
        title: info.title,
        addedAt: at,
        listMe: false,
        state: 'not-listed',
        extensions: info.extensions,
        infoCheckedAt: at,
        memberCount: info.memberCount,
        hubCount: info.hubCount,
        joinPolicy: info.joinPolicy,
        publicDirectory: info.publicDirectory,
        publicSearch: info.publicSearch,
        bannerUrl: info.bannerUrl,
        description: info.description,
      };
      this.db.saveWebringHubs([...this.db.getWebringHubs(), record]);
    }

    const visibility = opts.visibility || 'members';
    const webringOptIn = visibility === 'private' ? false : Boolean(opts.webringOptIn);
    const cleanMsg = (opts.message || '').trim().slice(0, 500);
    const extra: Record<string, unknown> = {
      entryType: 'member',
      visibility,
      webringOptIn,
      ...(cleanMsg ? { message: cleanMsg } : {}),
    };
    const signedBody = await this.signCommunityAction(url, 'join', extra);
    const res = await this.request(`${url}/api/members/join`, { method: 'POST', body: signedBody });
    const data = res.json as { status?: string; member?: { joinedAt?: string; visibility?: string; webringOptIn?: boolean } } | undefined;

    if (res.status === 200 || res.status === 201 || res.status === 202) {
      const isActive = data?.status === 'active';
      return this.update(url, {
        title: info.title,
        description: info.description,
        bannerUrl: info.bannerUrl,
        memberCount: info.memberCount,
        hubCount: info.hubCount,
        joinPolicy: info.joinPolicy,
        publicDirectory: info.publicDirectory,
        publicSearch: info.publicSearch,
        extensions: info.extensions,
        infoCheckedAt: at,
        membership: isActive ? 'member' : 'pending',
        visibility,
        webringOptIn,
        listMe: isActive,
        state: isActive ? 'listed' : 'not-listed',
        ...(isActive ? { joinedAt: data?.member?.joinedAt || at, lastListedAt: at } : { requestedAt: at }),
        lastError: undefined,
      });
    }
    const msg = errorMessage(res, `${info.title} refused the join request`);
    this.update(url, { lastError: msg });
    throw new Error(msg);
  }

  public async setCommunityVisibility(
    rawUrl: string,
    visibility: 'private' | 'members' | 'public',
    webringOptIn: boolean
  ): Promise<WebringHubRecord> {
    const record = this.find(rawUrl);
    const effectiveOptIn = visibility === 'private' ? false : Boolean(webringOptIn);
    const profile = this.db.getProfile();
    const did = siteUrlToDidWeb(normalizeSiteUrl(profile.siteUrl));
    const signedBody = await this.signCommunityAction(record.url, 'set-visibility', {
      visibility,
      webringOptIn: effectiveOptIn,
    });
    const res = await this.request(`${record.url}/api/members/${encodeURIComponent(did)}/visibility`, {
      method: 'POST',
      body: signedBody,
    });
    if (res.status !== 200) {
      throw new Error(errorMessage(res, `Could not update visibility on ${record.title}`));
    }
    if (visibility === 'private') {
      this.memberSessions.delete(record.url);
    }
    return this.update(record.url, {
      visibility,
      webringOptIn: effectiveOptIn,
      lastError: undefined,
    });
  }

  public async leaveCommunity(rawUrl: string): Promise<WebringHubRecord> {
    const record = this.find(rawUrl);
    this.memberSessions.delete(record.url);
    const updated = await this.unlistSite(record.url);
    return this.update(updated.url, {
      membership: 'removed',
      webringOptIn: false,
      listMe: false,
      state: 'not-listed',
    });
  }

  public async refreshCommunityStatus(rawUrl: string): Promise<WebringHubRecord> {
    const record = this.find(rawUrl);
    const at = this.now().toISOString();
    const info = await this.lookupCommunity(record.url).catch(() => null);
    const patch: Partial<WebringHubRecord> = {
      ...(info
        ? {
            title: info.title,
            description: info.description,
            bannerUrl: info.bannerUrl,
            memberCount: info.memberCount,
            hubCount: info.hubCount,
            joinPolicy: info.joinPolicy,
            publicDirectory: info.publicDirectory,
            publicSearch: info.publicSearch,
            extensions: info.extensions,
            infoCheckedAt: at,
          }
        : {}),
    };

    try {
      const profile = this.db.getProfile();
      const did = siteUrlToDidWeb(normalizeSiteUrl(profile.siteUrl));
      const signedBody = await this.signCommunityAction(record.url, 'status');
      const res = await this.request(`${record.url}/api/members/${encodeURIComponent(did)}/status`, {
        method: 'POST',
        body: signedBody,
      });
      const data = res.json as { status?: string; visibility?: string; webringOptIn?: boolean; joinedAt?: string } | undefined;
      if (res.status === 200 && data) {
        patch.lastError = undefined;
        if (data.status === 'active') {
          patch.membership = 'member';
          patch.listMe = true;
          patch.state = 'listed';
          if (data.visibility === 'private' || data.visibility === 'members' || data.visibility === 'public') {
            patch.visibility = data.visibility;
          }
          patch.webringOptIn = Boolean(data.webringOptIn);
          if (data.joinedAt) patch.joinedAt = data.joinedAt;
        } else if (data.status === 'pending') {
          patch.membership = 'pending';
          patch.listMe = false;
        } else {
          patch.membership = record.membership === 'pending' ? 'rejected' : 'none';
          patch.listMe = false;
          patch.state = 'not-listed';
        }
      } else {
        patch.state = 'error';
        patch.lastError = errorMessage(res, `Could not check status on ${record.title}`);
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      patch.state = 'error';
      patch.lastError = `Could not reach ${record.title}: ${rawMsg}`;
    }

    return this.update(record.url, patch);
  }

  public async getMemberSession(rawUrl: string, forceRefresh = false): Promise<string> {
    const record = this.find(rawUrl);
    const nowMs = this.now().getTime();
    const cached = this.memberSessions.get(record.url);
    if (!forceRefresh && cached && cached.expiresAtMs - nowMs > 5 * 60 * 1000) {
      return cached.token;
    }
    const signedBody = await this.signCommunityAction(record.url, 'session');
    const res = await this.request(`${record.url}/api/members/session`, {
      method: 'POST',
      body: signedBody,
    });
    const data = res.json as { token?: string; expiresAt?: string } | undefined;
    if (res.status !== 200 || !data?.token) {
      throw new Error(errorMessage(res, `Could not start a member session on ${record.title}`));
    }
    const expMs = data.expiresAt ? Date.parse(data.expiresAt) : nowMs + 3600 * 1000;
    this.memberSessions.set(record.url, {
      token: data.token,
      expiresAtMs: Number.isFinite(expMs) ? expMs : nowMs + 3600 * 1000,
    });
    return data.token;
  }

  private async memberGet(hubUrl: string, pathAndQuery: string): Promise<PublicJsonResponse> {
    const token = await this.getMemberSession(hubUrl, false);
    const res = await this.request(`${hubUrl}${pathAndQuery}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) {
      this.memberSessions.delete(hubUrl);
      const freshToken = await this.getMemberSession(hubUrl, true);
      return this.request(`${hubUrl}${pathAndQuery}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${freshToken}` },
      });
    }
    return res;
  }

  public async navigateCommunity(
    rawUrl: string,
    dir: 'next' | 'prev' | 'random',
    fromDid?: string
  ): Promise<{ member: CommunityMemberEntry; position: number; total: number }> {
    const record = this.find(rawUrl);
    const q = fromDid ? `?from=${encodeURIComponent(fromDid)}` : '';
    const res = await this.memberGet(record.url, `/api/members/ring/${dir}${q}`);
    const data = res.json as { member?: CommunityMemberEntry; position?: number; total?: number } | undefined;
    if (res.status !== 200 || !data?.member) {
      throw new Error(errorMessage(res, `Could not browse ${record.title}`));
    }
    return {
      member: data.member,
      position: Number(data.position || 1),
      total: Number(data.total || 1),
    };
  }

  public async listCommunityMembers(
    rawUrl: string,
    opts: { q?: string; type?: 'member' | 'hub' | 'all'; limit?: number; offset?: number } = {}
  ): Promise<{ total: number; members: CommunityMemberEntry[] }> {
    const record = this.find(rawUrl);
    const params = new URLSearchParams();
    if (opts.q) params.set('q', opts.q);
    if (opts.type && opts.type !== 'all') params.set('type', opts.type);
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.offset) params.set('offset', String(opts.offset));
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await this.memberGet(record.url, `/api/members${qs}`);
    const data = res.json as { total?: number; members?: CommunityMemberEntry[] } | undefined;
    if (res.status !== 200 || !data) {
      throw new Error(errorMessage(res, `Could not load members of ${record.title}`));
    }
    return {
      total: Number(data.total || 0),
      members: Array.isArray(data.members) ? data.members : [],
    };
  }

  // ==================== Phase A4: Hub Community Library Client ====================

  public async listCommunityLibrary(
    rawUrl: string,
    opts: { q?: string; category?: string; tag?: string; pinned?: boolean; limit?: number } = {}
  ): Promise<{ hubTitle: string; total: number; docs: Array<Record<string, unknown>> }> {
    const hubUrl = normalizeWebringHubUrl(rawUrl);
    const params = new URLSearchParams();
    if (opts.q?.trim()) params.set('q', opts.q.trim());
    if (opts.category?.trim()) params.set('category', opts.category.trim());
    if (opts.tag?.trim()) params.set('tag', opts.tag.trim());
    if (opts.pinned) params.set('pinned', '1');
    if (opts.limit) params.set('limit', String(Math.min(100, Math.max(1, Math.floor(opts.limit)))));
    const qs = params.toString();
    const res = await this.request(`${hubUrl}/api/ext/library/v1/docs${qs ? `?${qs}` : ''}`, { method: 'GET' });
    const data = res.json as { hubTitle?: string; total?: number; docs?: Array<Record<string, unknown>> } | undefined;
    if (res.status !== 200 || !data) {
      throw new Error(errorMessage(res, `Could not load Community Library from ${hubUrl}`));
    }
    return {
      hubTitle: str(data.hubTitle, 160) || hubUrl,
      total: Number(data.total || 0),
      docs: Array.isArray(data.docs) ? data.docs : [],
    };
  }

  public async readCommunityLibraryDoc(rawUrl: string, docId: string): Promise<Record<string, unknown>> {
    const hubUrl = normalizeWebringHubUrl(rawUrl);
    const res = await this.request(`${hubUrl}/api/ext/library/v1/docs/${encodeURIComponent(docId.trim())}`, {
      method: 'GET',
    });
    const data = res.json as { doc?: Record<string, unknown> } | undefined;
    if (res.status !== 200 || !data?.doc) {
      throw new Error(errorMessage(res, `Could not read library document "${docId}" from ${hubUrl}`));
    }
    return data.doc;
  }

  public async publishCommunityLibraryDoc(
    rawUrl: string,
    input: {
      id?: string;
      slug?: string;
      title: string;
      contentMd: string;
      category?: 'brief' | 'spec' | 'runbook' | 'decision' | 'reference';
      tags?: string[];
      pinned?: boolean;
    }
  ): Promise<Record<string, unknown>> {
    const hubUrl = normalizeWebringHubUrl(rawUrl);
    const profile = this.db.getProfile();
    const did = siteUrlToDidWeb(normalizeSiteUrl(profile.siteUrl));
    const { privateKeyPem } = this.db.getKeys();
    const timestamp = this.now().toISOString();
    const title = String(input.title || '').trim();
    const category = (input.category || 'reference').toLowerCase();
    const signable = {
      action: 'library-publish',
      did,
      title,
      category,
      timestamp,
    };
    const signature = signWebringHubPayload(signable, privateKeyPem);
    const res = await this.request(`${hubUrl}/api/ext/library/v1/docs`, {
      method: 'POST',
      body: {
        ...(input.id ? { id: input.id } : {}),
        ...(input.slug ? { slug: input.slug } : {}),
        title,
        contentMd: input.contentMd,
        category,
        tags: Array.isArray(input.tags) ? input.tags : [],
        pinned: Boolean(input.pinned),
        did,
        timestamp,
        signature,
      },
    });
    const data = res.json as { doc?: Record<string, unknown> } | undefined;
    if ((res.status !== 200 && res.status !== 201) || !data?.doc) {
      throw new Error(errorMessage(res, `Could not publish library document to ${hubUrl}`));
    }
    return data.doc;
  }
}
