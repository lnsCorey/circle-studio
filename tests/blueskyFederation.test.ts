import { describe, it, expect, afterEach, vi } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { KeyCipher } from '../electron/security/keyVault';
import { StudioDatabase } from '../electron/db/database';
import {
  AtprotoBridge,
  atUriToBlueskyWebUrl,
  formatBlueskyPost,
  normalizePdsUrl,
} from '../electron/services/atprotoBridge';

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

describe('Phase E1: Client-Side Bluesky (ATProto) Federation', () => {
  it('formats <=300-char Bluesky posts with accurate UTF-8 byte-offset link and hashtag facets', () => {
    const formatted = formatBlueskyPost({
      title: 'Hello IndieWeb 🚀',
      commentary: 'Testing direct client-side ATProto syndication from Circle Studio.',
      canonicalUrl: 'https://hub.example.com/~alex/#post-1',
      tags: ['#webring', 'indieweb'],
    });
    expect(formatted.charCount).toBeLessThanOrEqual(300);
    expect(formatted.text).toContain('https://hub.example.com/~alex/#post-1');
    expect(formatted.text).toContain('#webring');
    expect(formatted.text).toContain('#indieweb');

    const linkFacet = formatted.facets.find((f) => f.features[0].$type === 'app.bsky.richtext.facet#link');
    expect(linkFacet).toBeDefined();
    const textBuf = Buffer.from(formatted.text, 'utf8');
    expect(textBuf.subarray(linkFacet!.index.byteStart, linkFacet!.index.byteEnd).toString('utf8')).toBe(
      'https://hub.example.com/~alex/#post-1'
    );

    // Long text is cleanly truncated within 300 chars while preserving canonical URL
    const longFormatted = formatBlueskyPost({
      title: 'Long Post',
      commentary: 'A'.repeat(450),
      canonicalUrl: 'https://alice.example.com/#long',
      tags: ['test'],
    });
    expect(longFormatted.charCount).toBeLessThanOrEqual(300);
    expect(longFormatted.text).toContain('https://alice.example.com/#long');
  });

  it('normalizes PDS URLs and converts AT URIs to bsky.app web URLs', () => {
    expect(normalizePdsUrl('')).toBe('https://bsky.social');
    expect(normalizePdsUrl('pds.example.com/')).toBe('https://pds.example.com');
    expect(atUriToBlueskyWebUrl('at://did:plc:abc123/app.bsky.feed.post/3kxyz', '@alex.bsky.social')).toBe(
      'https://bsky.app/profile/alex.bsky.social/post/3kxyz'
    );
  });

  it('tests connection, cross-posts, pulls replies, and replies back via ATProto XRPC', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      const jsonRes = (status: number, data: unknown) =>
        new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

      if (url.endsWith('/xrpc/com.atproto.server.createSession')) {
        if (body.password !== 'app-pass-1234') {
          return jsonRes(401, { error: 'AuthenticationRequired', message: 'Invalid password' });
        }
        return jsonRes(200, {
          did: 'did:plc:alex123',
          handle: 'alex.bsky.social',
          accessJwt: 'jwt-token-xyz',
        });
      }

      if (url.endsWith('/xrpc/com.atproto.repo.createRecord')) {
        expect(body.collection).toBe('app.bsky.feed.post');
        const isReply = Boolean(body.record?.reply);
        return jsonRes(200, {
          uri: isReply
            ? 'at://did:plc:alex123/app.bsky.feed.post/reply99'
            : 'at://did:plc:alex123/app.bsky.feed.post/root1',
          cid: isReply ? 'cid-reply99' : 'cid-root1',
        });
      }

      if (url.includes('/xrpc/app.bsky.feed.getPostThread')) {
        return jsonRes(200, {
          thread: {
            post: {
              uri: 'at://did:plc:alex123/app.bsky.feed.post/root1',
              cid: 'cid-root1',
              author: { handle: 'alex.bsky.social', displayName: 'Alex' },
              record: { text: 'Root post', createdAt: '2026-11-30T10:00:00Z' },
            },
            replies: [
              {
                post: {
                  uri: 'at://did:plc:sam456/app.bsky.feed.post/rep1',
                  cid: 'cid-rep1',
                  author: { handle: 'sam.bsky.social', displayName: 'Sam' },
                  record: { text: 'Awesome work!', createdAt: '2026-11-30T10:05:00Z' },
                },
              },
            ],
          },
        });
      }

      if (url.endsWith('/xrpc/com.atproto.repo.deleteRecord')) {
        expect(body.collection).toBe('app.bsky.feed.post');
        expect(body.rkey).toBe('root1');
        return jsonRes(200, {});
      }

      return jsonRes(404, { error: 'NotFound' });
    });

    const bridge = new AtprotoBridge();
    const creds = { handle: 'alex.bsky.social', pdsUrl: 'https://bsky.social', appPassword: 'app-pass-1234' };

    const conn = await bridge.testConnection(creds);
    expect(conn.ok).toBe(true);
    expect(conn.did).toBe('did:plc:alex123');

    const cross = await bridge.crossPostItem(creds, {
      itemId: 'item-1',
      title: 'Zero-Trust Relay',
      commentary: 'Live now!',
      canonicalUrl: 'https://hub.example.com/~alex/#item-1',
      tags: ['webring'],
    });
    expect(cross.ok).toBe(true);
    expect(cross.uri).toBe('at://did:plc:alex123/app.bsky.feed.post/root1');
    expect(cross.webUrl).toBe('https://bsky.app/profile/alex.bsky.social/post/root1');

    const replies = await bridge.pullRepliesForPost(creds, 'item-1', cross.uri!, cross.cid!);
    expect(replies).toHaveLength(1);
    expect(replies[0].authorHandle).toBe('sam.bsky.social');
    expect(replies[0].body).toBe('Awesome work!');

    const replyRes = await bridge.replyToPost(creds, {
      text: 'Thanks Sam!',
      rootUri: cross.uri!,
      rootCid: cross.cid!,
      parentUri: replies[0].externalUri,
      parentCid: replies[0].externalCid,
    });
    expect(replyRes.ok).toBe(true);
    expect(replyRes.uri).toBe('at://did:plc:alex123/app.bsky.feed.post/reply99');

    const delRes = await bridge.deletePost(creds, cross.uri!);
    expect(delRes.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
  });

  it('seals Bluesky App Password in SQLite and persists syndications and replies', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-bsky-db-'));
    tempDirs.push(tmpDir);

    const db = new StudioDatabase(tmpDir, 'persona.sqlite', {
      keyCipher: makeMockMachineCipher('bsky-test-keychain'),
    });

    const saved = db.saveBlueskyFederationSettings({
      enabled: true,
      handle: '@alex.bsky.social',
      pdsUrl: 'https://bsky.social/',
      did: 'did:plc:alex123',
      defaultCrossPost: true,
      appPassword: 'super-secret-app-pass',
    });
    expect(saved.handle).toBe('alex.bsky.social');
    expect(saved.hasAppPassword).toBe(true);
    expect(saved.appPassword).toBeUndefined(); // Never leaked by default

    const withSecret = db.getBlueskyFederationSettings({ includeSecret: true });
    expect(withSecret.appPassword).toBe('super-secret-app-pass');

    db.recordFederatedSyndication({
      itemId: 'item-1',
      network: 'bluesky',
      externalUri: 'at://did:plc:alex123/app.bsky.feed.post/root1',
      externalCid: 'cid-root1',
      webUrl: 'https://bsky.app/profile/alex.bsky.social/post/root1',
      postedAt: '2026-11-30T10:00:00Z',
      lastError: '',
    });
    expect(db.getFederatedSyndications('item-1')).toHaveLength(1);

    db.upsertFederatedReplies([
      {
        id: 'bsky:at://did:plc:sam456/app.bsky.feed.post/rep1',
        itemId: 'item-1',
        network: 'bluesky',
        externalUri: 'at://did:plc:sam456/app.bsky.feed.post/rep1',
        externalCid: 'cid-rep1',
        rootUri: 'at://did:plc:alex123/app.bsky.feed.post/root1',
        rootCid: 'cid-root1',
        authorHandle: 'sam.bsky.social',
        authorName: 'Sam',
        authorAvatar: '',
        body: 'Awesome work!',
        webUrl: 'https://bsky.app/profile/sam.bsky.social/post/rep1',
        createdAt: '2026-11-30T10:05:00Z',
      },
    ]);
    expect(db.getFederatedReplies('item-1')).toHaveLength(1);

    db.deleteFederatedDataForItem('item-1');
    expect(db.getFederatedSyndications('item-1')).toHaveLength(0);
    expect(db.getFederatedReplies('item-1')).toHaveLength(0);

    db.clearBlueskyFederationSettings();
    expect(db.getBlueskyFederationSettings().hasAppPassword).toBe(false);

    db.close();
  });
});
