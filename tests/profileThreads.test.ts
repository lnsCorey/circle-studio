import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';

const tmpDirs: string[] = [];

function makeStudio(): { db: StudioDatabase; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-threads-'));
  tmpDirs.push(dir);
  const db = new StudioDatabase(path.join(dir, 'studio.db'));
  db.updateProfile({
    displayName: 'Bob',
    siteUrl: 'https://bob.example',
    theme: 'neo-webring',
  });
  return { db, dir };
}

afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      // ignore Windows temp cleanup races
    }
  }
});

describe('Profile conversation threads (static + Hub hydration)', () => {
  it('separates publishComments opt-in from publishEndorsements in connections.json', () => {
    const { db } = makeStudio();
    try {
      const post = db.createItem({
        type: 'post',
        title: 'Hello world',
        commentary: 'First post!',
      });

      db.upsertEndorsement({
        targetCanonicalUrl: post.canonicalUrl,
        authorSiteUrl: 'https://alice.example',
        authorName: 'Alice',
        authorAvatarUrl: '',
        type: 'comment',
        commentary: 'Nice post Bob!',
        sourceItemUrl: 'https://alice.example/api/items.json#c1',
        createdAt: '2026-12-07T10:00:00.000Z',
        verifiedSignature: true,
      });
      db.upsertEndorsement({
        targetCanonicalUrl: post.canonicalUrl,
        authorSiteUrl: 'https://alice.example',
        authorName: 'Alice',
        authorAvatarUrl: '',
        type: 'like',
        commentary: '',
        sourceItemUrl: 'https://alice.example/api/items.json#l1',
        createdAt: '2026-12-07T10:01:00.000Z',
        verifiedSignature: true,
      });

      // Default: both off -> nothing exported
      let bundle = db.buildSignedSiteBundle({ publish: true });
      expect(bundle.connections.endorsements).toHaveLength(0);

      // publishComments only -> comments exported, likes withheld
      db.updateProfile({ publishSettings: { publishComments: true, publishEndorsements: false } });
      bundle = db.buildSignedSiteBundle({ publish: true });
      expect(bundle.connections.endorsements).toHaveLength(1);
      expect(bundle.connections.endorsements[0].type).toBe('comment');

      // publishEndorsements -> both comments and likes exported
      db.updateProfile({ publishSettings: { publishComments: false, publishEndorsements: true } });
      bundle = db.buildSignedSiteBundle({ publish: true });
      expect(bundle.connections.endorsements).toHaveLength(2);
    } finally {
      db.close();
    }
  });

  it('resolves multi-level reply chains from network_feed into endorsements regardless of crawl order', () => {
    const { db } = makeStudio();
    try {
      const post = db.createItem({
        type: 'post',
        title: 'Weekend hike',
        commentary: 'Great views today.',
      });

      // Friend C replies to Friend A's comment BEFORE Friend A's comment is resolved
      db.upsertNetworkFeedEntry({
        friendSiteUrl: 'https://carol.example',
        friendName: 'Carol',
        friendAvatarUrl: '',
        friendDid: 'did:web:carol.example',
        entryType: 'comment',
        title: 'Weekend hike',
        canonicalUrl: 'https://carol.example/api/items.json#c2',
        targetUrl: 'https://alice.example/api/items.json#c1',
        commentary: 'Agreed with Alice!',
        mediaUrl: '',
        tags: [],
        createdAt: '2026-12-07T10:10:00.000Z',
        verifiedSignature: true,
      });

      // Friend D replies to Friend C's reply (3rd level)
      db.upsertNetworkFeedEntry({
        friendSiteUrl: 'https://dave.example',
        friendName: 'Dave',
        friendAvatarUrl: '',
        friendDid: 'did:web:dave.example',
        entryType: 'comment',
        title: 'Weekend hike',
        canonicalUrl: 'https://dave.example/api/items.json#c3',
        targetUrl: 'https://carol.example/api/items.json#c2',
        commentary: 'Count me in next time!',
        mediaUrl: '',
        tags: [],
        createdAt: '2026-12-07T10:15:00.000Z',
        verifiedSignature: true,
      });

      // Friend A comments directly on Bob's post
      db.upsertNetworkFeedEntry({
        friendSiteUrl: 'https://alice.example',
        friendName: 'Alice',
        friendAvatarUrl: '',
        friendDid: 'did:web:alice.example',
        entryType: 'comment',
        title: 'Weekend hike',
        canonicalUrl: 'https://alice.example/api/items.json#c1',
        targetUrl: post.canonicalUrl,
        commentary: 'Which trail was this?',
        mediaUrl: '',
        tags: [],
        createdAt: '2026-12-07T10:05:00.000Z',
        verifiedSignature: true,
      });

      // Unrelated comment on someone else's post should NOT be pulled in
      db.upsertNetworkFeedEntry({
        friendSiteUrl: 'https://carol.example',
        friendName: 'Carol',
        friendAvatarUrl: '',
        friendDid: 'did:web:carol.example',
        entryType: 'comment',
        title: 'Other topic',
        canonicalUrl: 'https://carol.example/api/items.json#other',
        targetUrl: 'https://stranger.example/api/items.json#p99',
        commentary: 'Not related to Bob.',
        mediaUrl: '',
        tags: [],
        createdAt: '2026-12-07T10:20:00.000Z',
        verifiedSignature: true,
      });

      const added = db.resolveThreadEndorsements();
      expect(added).toBe(3);

      const endorsements = db.getEndorsements();
      const urls = endorsements.map((e) => e.sourceItemUrl).sort();
      expect(urls).toEqual([
        'https://alice.example/api/items.json#c1',
        'https://carol.example/api/items.json#c2',
        'https://dave.example/api/items.json#c3',
      ]);
    } finally {
      db.close();
    }
  });

  it('embeds nested comment tree helpers and webring-hub live hydration in exported HTML', () => {
    const { db } = makeStudio();
    try {
      db.updateProfile({
        publishSettings: {
          publishComments: true,
          commentProvider: 'webring-hub',
          commentHubUrl: 'https://hub.example.org/',
        },
      });
      const post = db.createItem({
        type: 'post',
        title: 'Launch day',
        commentary: 'Site is live!',
      });
      db.upsertEndorsement({
        targetCanonicalUrl: post.canonicalUrl,
        authorSiteUrl: 'https://alice.example',
        authorName: 'Alice',
        authorAvatarUrl: '',
        type: 'comment',
        commentary: 'Congrats!',
        sourceItemUrl: 'https://alice.example/api/items.json#c1',
        createdAt: '2026-12-07T11:00:00.000Z',
        verifiedSignature: true,
      });

      const gen = new StaticSiteGenerator(db);
      const bundle = db.buildSignedSiteBundle({ publish: true });
      expect(bundle.profile.commentConfig?.provider).toBe('webring-hub');
      expect(bundle.profile.commentConfig?.hubUrl).toBe('https://hub.example.org');

      const html = gen.buildStandaloneProfileHtml(bundle);
      expect(html).toContain('function getCommentTreeFor(');
      expect(html).toContain('function renderThreadSection(');
      expect(html).toContain('wr-thread-children');
      expect(html).toContain('↩ Reply');
      expect(html).toContain('/api/ext/social/v1/thread-counts?did=');
      expect(html).toContain('/api/ext/social/v1/thread?did=');
      expect(html).toContain('https://hub.example.org');

      // Every inline <script> in the generated HTML must parse with zero syntax errors
      const scriptMatches = Array.from(html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi));
      expect(scriptMatches.length).toBeGreaterThan(0);
      for (const m of scriptMatches) {
        expect(() => new Function(m[1])).not.toThrow();
      }
    } finally {
      db.close();
    }
  });

  it('excludes blocked friends from exportedFriends, endorsements, and E2EE friends-feed recipients', () => {
    const { db } = makeStudio();
    try {
      db.updateProfile({
        publishSettings: {
          publishFriendsList: true,
          publishComments: true,
          publishEndorsements: true,
        },
      });
      const post = db.createItem({
        type: 'post',
        title: 'Public post',
        commentary: 'Hello!',
      });
      db.createItem({
        type: 'post',
        audience: 'friends',
        title: 'Friends-only update',
        commentary: 'Secret mutual-only note.',
      });

      // Add Alice as a public mutual friend with an X25519 key
      const aliceKeys = db.getKeys();
      db.addOrUpdateFriend({
        siteUrl: 'https://alice.example',
        displayName: 'Alice',
        visibility: 'public',
        connectionState: 'friend',
        x25519PublicKey: Buffer.from(aliceKeys.publicKeyPem).toString('base64url').slice(0, 43),
      });
      db.upsertEndorsement({
        targetCanonicalUrl: post.canonicalUrl,
        authorSiteUrl: 'https://alice.example',
        authorName: 'Alice',
        authorAvatarUrl: '',
        type: 'comment',
        commentary: 'Hey Bob!',
        sourceItemUrl: 'https://alice.example/api/items.json#c1',
        createdAt: '2026-12-14T10:00:00.000Z',
        verifiedSignature: true,
      });

      // Before blocking: Alice is in exported friends and endorsements
      let bundle = db.buildSignedSiteBundle({ publish: true });
      expect(bundle.connections.friends.map((f) => f.siteUrl)).toContain('https://alice.example');
      expect(bundle.connections.endorsements).toHaveLength(1);

      // Muting Alice: local-only preference, still exported
      db.setModeration('https://alice.example', 'mute');
      bundle = db.buildSignedSiteBundle({ publish: true });
      expect(bundle.connections.friends.map((f) => f.siteUrl)).toContain('https://alice.example');
      expect(bundle.connections.endorsements).toHaveLength(1);

      // Blocking Alice: stripped from exported friends, endorsements, and E2EE friends-feed recipients
      db.setModeration('https://alice.example', 'block');
      bundle = db.buildSignedSiteBundle({ publish: true });
      expect(bundle.connections.friends).toHaveLength(0);
      expect(bundle.connections.endorsements).toHaveLength(0);
      expect((bundle as unknown as { friendsFeed?: unknown }).friendsFeed).toBeUndefined();
    } finally {
      db.close();
    }
  });
});
