import crypto from 'crypto';
import { StudioDatabase } from '../db/database';
import {
  canonicalizeJson,
  FriendHandshakeDocument,
  normalizeSiteUrl,
  siteUrlToDidWeb,
} from '../../src/shared/schema';

export interface HubHandshakeEnvelope {
  id: number;
  senderDid: string;
  senderSiteUrl: string;
  kind: 'request' | 'accept' | 'revoke';
  nonce: string;
  payload: FriendHandshakeDocument | null;
  receivedAt: string;
  expiresAt: string;
}

function signCanonicalPayload(payload: Record<string, unknown>, privateKeyPem: string): string {
  const canonical = canonicalizeJson(payload);
  const sig = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKeyPem);
  return sig.toString('base64url');
}

function normalizeHubBase(hubUrl: string): string {
  return hubUrl.trim().replace(/\/+$/, '');
}

/**
 * Client for Webring Hub's optional `friend-handshake` passive mailbox extension.
 * All requests are signed with the persona's local Ed25519 private key.
 */
export class HubHandshakeClient {
  constructor(
    private db: StudioDatabase,
    private fetchImpl: typeof fetch = fetch
  ) {}

  public async registerMailbox(
    hubUrl: string,
    acceptFrom: 'anyone' | 'hub_members' | 'off' = 'anyone'
  ): Promise<{ ok: boolean; did: string; acceptFrom: string }> {
    const profile = this.db.getProfile();
    const siteUrl = normalizeSiteUrl(profile.siteUrl);
    const did = siteUrlToDidWeb(siteUrl);
    const { publicKeyPem, privateKeyPem } = this.db.getKeys();
    const x25519 = this.db.getX25519Keys();
    const timestamp = new Date().toISOString();
    const signature = signCanonicalPayload(
      {
        action: 'friend-handshake:register',
        did,
        siteUrl,
        x25519PublicKey: x25519.publicKeyBase64Url,
        acceptFrom,
        timestamp,
      },
      privateKeyPem
    );

    const res = await this.fetchImpl(`${normalizeHubBase(hubUrl)}/api/ext/friend-handshake/v1/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        did,
        siteUrl,
        publicKeyPem,
        x25519PublicKey: x25519.publicKeyBase64Url,
        acceptFrom,
        timestamp,
        signature,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(String(data.message || data.error || `Hub register failed (${res.status})`));
    }
    return {
      ok: true,
      did: String(data.did || did),
      acceptFrom: String(data.acceptFrom || acceptFrom),
    };
  }

  public async sendHandshake(
    hubUrl: string,
    kind: 'request' | 'accept' | 'revoke',
    recipientSiteUrl: string,
    handshakeDoc: FriendHandshakeDocument
  ): Promise<{ ok: boolean; id: number }> {
    const profile = this.db.getProfile();
    const senderSiteUrl = normalizeSiteUrl(profile.siteUrl);
    const senderDid = siteUrlToDidWeb(senderSiteUrl);
    const recipientDid = siteUrlToDidWeb(normalizeSiteUrl(recipientSiteUrl));
    const { publicKeyPem, privateKeyPem } = this.db.getKeys();
    const timestamp = new Date().toISOString();
    const payloadJson = JSON.stringify(handshakeDoc);
    const payloadHash = crypto.createHash('sha256').update(payloadJson, 'utf8').digest('hex');
    const signature = signCanonicalPayload(
      {
        action: 'friend-handshake:send',
        kind,
        senderDid,
        recipientDid,
        nonce: handshakeDoc.nonce,
        payloadHash,
        timestamp,
      },
      privateKeyPem
    );

    const res = await this.fetchImpl(`${normalizeHubBase(hubUrl)}/api/ext/friend-handshake/v1/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        senderDid,
        senderSiteUrl,
        senderPublicKeyPem: publicKeyPem,
        recipientDid,
        nonce: handshakeDoc.nonce,
        payload: handshakeDoc,
        timestamp,
        signature,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(String(data.message || data.error || `Hub send failed (${res.status})`));
    }
    return { ok: true, id: Number(data.id || 0) };
  }

  public async pullEnvelopes(hubUrl: string): Promise<HubHandshakeEnvelope[]> {
    const profile = this.db.getProfile();
    const did = siteUrlToDidWeb(normalizeSiteUrl(profile.siteUrl));
    const { privateKeyPem } = this.db.getKeys();
    const timestamp = new Date().toISOString();
    const signature = signCanonicalPayload(
      {
        action: 'friend-handshake:pull',
        did,
        timestamp,
      },
      privateKeyPem
    );

    const res = await this.fetchImpl(`${normalizeHubBase(hubUrl)}/api/ext/friend-handshake/v1/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ did, timestamp, signature }),
    });
    const data = (await res.json().catch(() => ({}))) as { envelopes?: HubHandshakeEnvelope[]; message?: string };
    if (!res.ok) {
      throw new Error(String(data.message || `Hub pull failed (${res.status})`));
    }
    return Array.isArray(data.envelopes) ? data.envelopes : [];
  }

  public async ackEnvelopes(hubUrl: string, ids: number[]): Promise<{ ok: boolean; deleted: number }> {
    if (ids.length === 0) return { ok: true, deleted: 0 };
    const profile = this.db.getProfile();
    const did = siteUrlToDidWeb(normalizeSiteUrl(profile.siteUrl));
    const { privateKeyPem } = this.db.getKeys();
    const timestamp = new Date().toISOString();
    const idCsv = ids.join(',');
    const signature = signCanonicalPayload(
      {
        action: 'friend-handshake:ack',
        did,
        ids: idCsv,
        timestamp,
      },
      privateKeyPem
    );

    const res = await this.fetchImpl(`${normalizeHubBase(hubUrl)}/api/ext/friend-handshake/v1/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ did, ids, timestamp, signature }),
    });
    const data = (await res.json().catch(() => ({}))) as { deleted?: number; message?: string };
    if (!res.ok) {
      throw new Error(String(data.message || `Hub ack failed (${res.status})`));
    }
    return { ok: true, deleted: Number(data.deleted || 0) };
  }
}
