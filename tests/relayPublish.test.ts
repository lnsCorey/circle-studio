import { describe, it, expect, afterEach, vi } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { KeyCipher } from '../electron/security/keyVault';
import { resolveDeployMethod, StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import {
  buildSignedRelayClaim,
  buildSignedRelayUpload,
  SitePublisher,
} from '../electron/services/publisher';
import { canonicalizeJson, generateIdentityKeyPair } from '../src/shared/schema';

function makeMockMachineCipher(machineSecret: string): KeyCipher {
  const key = crypto.createHash('sha256').update(machineSecret).digest();
  return {
    isAvailable: () => true,
    encrypt: (plain: string) => {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), ct]);
    },
    decrypt: (blob: Buffer) => {
      const iv = blob.subarray(0, 12);
      const tag = blob.subarray(12, 28);
      const ct = blob.subarray(28);
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
    },
  };
}

const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('Phase D: Community Relay Hosting (Zero-Trust Dumb Static Storage)', () => {
  it('builds verifiable Ed25519 signatures for relay claim and file upload payloads', () => {
    const keys = generateIdentityKeyPair();
    const claim = buildSignedRelayClaim({
      handle: 'Alice-Dev',
      publicKeyPem: keys.publicKeyPem,
      privateKeyPem: keys.privateKeyPem,
      inviteCode: 'INV-1234',
      timestamp: '2026-11-30T12:00:00Z',
    });
    expect(claim.handle).toBe('alice-dev');
    const { signature: claimSig, ...claimUnsigned } = claim;
    expect(
      crypto.verify(
        null,
        Buffer.from(canonicalizeJson(claimUnsigned), 'utf8'),
        keys.publicKeyPem,
        Buffer.from(claimSig, 'base64url')
      )
    ).toBe(true);

    const content = Buffer.from('hello relay');
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    const upload = buildSignedRelayUpload({
      handle: 'alice-dev',
      files: [{ path: 'index.html', sha256, contentBase64: content.toString('base64') }],
      deletePaths: ['old.html'],
      privateKeyPem: keys.privateKeyPem,
      timestamp: '2026-11-30T12:01:00Z',
    });
    const signable = {
      handle: 'alice-dev',
      timestamp: '2026-11-30T12:01:00Z',
      fileDigests: [{ path: 'index.html', sha256 }],
      deletePaths: ['old.html'],
    };
    expect(
      crypto.verify(
        null,
        Buffer.from(canonicalizeJson(signable), 'utf8'),
        keys.publicKeyPem,
        Buffer.from(upload.signature, 'base64url')
      )
    ).toBe(true);
  });

  it('probes, claims, delta-publishes, skips unchanged publish, and unpublishes against a mock relay', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-relay-studio-'));
    tempDirs.push(tmpDir);

    const relayUrl = 'https://relay.example.com';
    const claimedKeys = new Map<string, string>();
    const hostedFiles = new Map<string, Buffer>();
    let uploadCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      const jsonResponse = (status: number, data: unknown) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });

      if (method === 'GET' && url === `${relayUrl}/api/ext/relay/v1/info`) {
        return jsonResponse(200, {
          relay: true,
          baseUrl: relayUrl,
          requireInviteCode: false,
          maxSlotBytes: 52428800,
          maxFileBytes: 10485760,
          maxSlots: 50,
          slotCount: claimedKeys.size,
        });
      }

      if (method === 'POST' && url === `${relayUrl}/api/ext/relay/v1/claim`) {
        const { signature, ...unsigned } = body;
        const ok = crypto.verify(
          null,
          Buffer.from(canonicalizeJson(unsigned), 'utf8'),
          body.publicKeyPem,
          Buffer.from(signature, 'base64url')
        );
        if (!ok) return jsonResponse(403, { ok: false, message: 'Bad signature' });
        claimedKeys.set(body.handle, body.publicKeyPem);
        return jsonResponse(201, {
          ok: true,
          handle: body.handle,
          did: `did:web:relay.example.com:${body.handle}`,
          siteUrl: `${relayUrl}/${body.handle}`,
          quotaBytes: 52428800,
          usedBytes: 0,
        });
      }

      if (method === 'POST' && url === `${relayUrl}/api/ext/relay/v1/files`) {
        uploadCalls++;
        const pubPem = claimedKeys.get(body.handle);
        const signable = {
          handle: body.handle,
          timestamp: body.timestamp,
          fileDigests: (body.files || []).map((f: { path: string; sha256: string }) => ({
            path: f.path,
            sha256: f.sha256,
          })),
          deletePaths: body.deletePaths || [],
        };
        const ok =
          Boolean(pubPem) &&
          crypto.verify(
            null,
            Buffer.from(canonicalizeJson(signable), 'utf8'),
            pubPem!,
            Buffer.from(body.signature, 'base64url')
          );
        if (!ok) return jsonResponse(403, { ok: false, message: 'Bad upload signature' });
        for (const f of body.files || []) {
          hostedFiles.set(f.path, Buffer.from(f.contentBase64, 'base64'));
        }
        let deleted = 0;
        for (const dp of body.deletePaths || []) {
          if (hostedFiles.delete(dp)) deleted++;
        }
        return jsonResponse(200, {
          ok: true,
          handle: body.handle,
          uploaded: (body.files || []).length,
          deleted,
          fileCount: hostedFiles.size,
        });
      }

      if (method === 'POST' && url === `${relayUrl}/api/ext/relay/v1/release`) {
        const pubPem = claimedKeys.get(body.handle);
        const signable = {
          action: 'release',
          handle: body.handle,
          timestamp: body.timestamp,
        };
        const ok =
          Boolean(pubPem) &&
          crypto.verify(
            null,
            Buffer.from(canonicalizeJson(signable), 'utf8'),
            pubPem!,
            Buffer.from(body.signature, 'base64url')
          );
        if (!ok) return jsonResponse(403, { ok: false, message: 'Bad release signature' });
        const removedFiles = hostedFiles.size;
        hostedFiles.clear();
        claimedKeys.delete(body.handle);
        return jsonResponse(200, { ok: true, handle: body.handle, removedFiles });
      }

      return jsonResponse(404, { ok: false });
    });

    const db = new StudioDatabase(tmpDir, 'persona.sqlite', {
      keyCipher: makeMockMachineCipher('relay-test-machine'),
    });
    const generator = new StaticSiteGenerator(db);
    const publisher = new SitePublisher(generator);

    // 1. Probe
    const info = await publisher.probeRelay(relayUrl);
    expect(info).toMatchObject({ ok: true, maxSlotBytes: 52428800 });

    // 2. Claim
    const claim = await publisher.claimRelaySlot({ relayUrl, handle: 'alex' });
    expect(claim.ok).toBe(true);
    expect(claim.siteUrl).toBe(`${relayUrl}/alex`);

    db.updateProfile({
      displayName: 'Alex',
      siteUrl: claim.siteUrl!,
      publishSettings: { deployMethod: 'relay', relayUrl, relayHandle: 'alex' },
    });
    expect(resolveDeployMethod(db.getProfile().publishSettings)).toBe('relay');

    // 3. First publish uploads site bundle
    const stagingDir = path.join(tmpDir, 'staging');
    const pub1 = await publisher.publishToRelay(db.getProfile().publishSettings, stagingDir);
    expect(pub1.success).toBe(true);
    expect(pub1.mode).toBe('relay');
    expect(pub1.filesPublished).toBeGreaterThan(0);
    expect(hostedFiles.has('index.html')).toBe(true);
    expect(hostedFiles.has('.well-known/did.json')).toBe(true);
    expect(hostedFiles.has('.htaccess')).toBe(false);
    expect(hostedFiles.has('.nojekyll')).toBe(false);
    expect(hostedFiles.has('CNAME')).toBe(false);
    const callsAfterFirst = uploadCalls;

    // 4. Second publish with no changes skips network upload
    const pub2 = await publisher.publishToRelay(db.getProfile().publishSettings, stagingDir);
    expect(pub2.success).toBe(true);
    expect(pub2.filesPublished).toBe(0);
    expect(uploadCalls).toBe(callsAfterFirst);

    // 5. Unpublish cleans up hosted files
    const unpub = await publisher.unpublishRelay(db.getProfile().publishSettings);
    expect(unpub.success).toBe(true);
    expect(unpub.method).toBe('relay');
    expect(hostedFiles.size).toBe(0);

    db.close();
  });
});
