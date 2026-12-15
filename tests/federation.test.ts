import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as jpegJs from 'jpeg-js';
import { PNG } from 'pngjs';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as vm from 'vm';
import * as crypto from 'crypto';
import * as http from 'http';
import * as zlib from 'zlib';
import { DatabaseSync } from 'node:sqlite';
import { buildEditContextMenu } from '../electron/editContextMenu';
import {
  albumDisplay,
  AlbumItemSchema,
  albumIsPosted,
  AlbumsDocumentSchema,
  buildCanonicalUrl,
  buildDidDocument,
  buildWebringUri,
  canonicalizeJson,
  createKeyRotationCertificate,
  documentFingerprint,
  generateIdentityKeyPair,
  isPlaceholderSiteUrl,
  normalizeRingPagePath,
  normalizeSiteUrl,
  parseLayout,
  ProfileDocumentSchema,
  type Appearance,
  type LayoutBlock,
  type ProfileTheme,
  parseWebringUri,
  isUrlWithinSite,
  signDocument,
  siteUrlToDidWeb,
  verifyDocumentSignature,
  verifyKeyRotationChain,
  WebringManifestSchema,
} from '../src/shared/schema';
import { parseProxyUrl } from '../electron/security/proxyAgent';
import { planWindowProxy } from '../electron/security/windowProxy';
import { encodeQrMatrix } from '../src/studio/QrCodeSvg';
import { endorsementRowId, feedRowId, spkiFingerprint, STORED_SECRET_PLACEHOLDER, StudioDatabase } from '../electron/db/database';
import { formatFingerprint } from '../src/shared/fingerprint';
import { LEGACY_DEMO_PHOTOS, LEGACY_DEMO_PROFILE } from '../electron/db/legacyDemoContent';
import { buildRingDirectoryHtml, StaticSiteGenerator } from '../electron/services/siteGenerator';
import { renderTemplatePage } from '../electron/services/siteTemplates';
import { installPageEnhancements } from '../electron/services/pageEnhancements';
import {
  defaultConditionalJsonFetcher,
  defaultJsonFetcher,
  requestPublicJson,
  RingCrawler,
  SYNC_CONCURRENCY,
  type CrawlSiteResult,
} from '../electron/services/ringCrawler';
import { RingService } from '../electron/services/ringService';
import {
  WEBRING_HUB_INFO_MAX_AGE_MS,
  WEBRING_HUB_PING_MAX_WAIT_MS,
  WebringHubService,
  webringHubSupports,
  normalizeWebringHubUrl,
  parseWebringHubExtensions,
  publicKeyFingerprint,
  type WebringHubRequester,
} from '../electron/services/webringHubService';
import {
  defaultPersonaSchedule,
  defaultSchedulerConfig,
  JobResult,
  jobNextRunAt,
  nextRunAt,
  Scheduler,
} from '../electron/services/scheduler';
import { AutoPublisher } from '../electron/services/autoPublisher';
import { publishTo, runScheduledPublish } from '../electron/services/jobs';
import { isPrivateNetworkAddress } from '../electron/security/networkGuard';
import { PersonaManager } from '../electron/services/personaManager';
import { gitBlobSha, SitePublisher } from '../electron/services/publisher';
import { savePost, unsavePost } from '../electron/services/savedPosts';
import {
  cleanUpLibrary,
  deletePhotoWithFiles,
  importPhotosIntoAlbum,
  MediaLibrary,
  optimizeLegacyPhotos,
  replacePhotoImage,
  setProfileImageFromFile,
  sha256Hex,
} from '../electron/services/mediaLibrary';
import { readJpegOrientation, UnsupportedImageError } from '../electron/services/imagePipeline';
import { markdownToPlainText, renderMarkdown } from '../src/shared/markdown';
import { applySyncPlan, hashStagedFiles, planSync } from '../electron/services/publishSync';
import { KeyCipher, KeyVaultUnavailableError } from '../electron/security/keyVault';
import { LocalPreviewServer } from '../electron/services/localPreviewServer';
import { WebringMcpServer } from '../electron/mcp/mcpServer';
import { GitHubDeviceLogin } from '../electron/services/githubAuth';
import {
  checkLiveSite,
  configureGitHubSite,
  connectGitHub,
  expectedGitHubSiteUrl,
  getSetupStatus,
  publishGitHubSite,
  SetupGitHubApi,
  SetupStatus,
} from '../electron/services/setupService';
import type { PagesBuildStatus } from '../electron/services/publisher';
import { McpHttpServer } from '../electron/mcp/mcpHttpServer';

/**
 * Deletes a test's temp folder. Windows can't delete a file another handle still has open (a
 * test's SQLite database, until it's garbage-collected), so there a leftover folder in the OS
 * temp directory is accepted instead of failing the test.
 */
function removeTempDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (process.platform === 'win32' && (code === 'EPERM' || code === 'EBUSY')) return;
    throw err;
  }
}

/**
 * Stands in for the OS keychain (Electron safeStorage) the running app has, for tests that model
 * the app storing passwords, tokens or a proxy login. Without one, new secrets need consent.
 */
const TEST_CIPHER: KeyCipher = {
  isAvailable: () => true,
  encrypt: (plainText) => Buffer.from(plainText, 'utf8').reverse(),
  decrypt: (cipherText) => Buffer.from(cipherText).reverse().toString('utf8'),
};

/**
 * Rewrites one of a site's published documents as its owner would: signed with the site key, with
 * the manifest's digest of it updated and the manifest signed again. (A document changed without
 * its manifest no longer matches the manifest's digest, and friends refuse it.)
 */
function republishDocument(
  outDir: string,
  relPath: string,
  key: 'albums' | 'items' | 'connections' | 'profile',
  doc: Record<string, unknown>,
  siteUrl: string,
  privateKeyPem: string
): void {
  const did = siteUrlToDidWeb(siteUrl);
  const signed = signDocument(doc, did, privateKeyPem);
  fs.writeFileSync(path.join(outDir, relPath), JSON.stringify(signed));
  const manifestPath = path.join(outDir, 'api/manifest.json');
  const { proof: _proof, ...manifest } = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.documents = { ...(manifest.documents || {}), [key]: { sha256: documentFingerprint(signed) } };
  fs.writeFileSync(manifestPath, JSON.stringify(signDocument(manifest, did, privateKeyPem)));
}

describe('Webring Schema, DID Identity & Ed25519 Signatures', () => {
  it('converts website URLs into standard W3C / ATProto did:web identifiers', () => {
    expect(siteUrlToDidWeb('https://alice.indiering.social')).toBe(
      'did:web:alice.indiering.social'
    );
    expect(siteUrlToDidWeb('https://example.com/users/bob/')).toBe(
      'did:web:example.com:users:bob'
    );
  });

  it('builds deterministic canonical URLs for albums, photos, and shared items', () => {
    expect(buildCanonicalUrl('https://alice.example.com/', 'albums', 'alb-1')).toBe(
      'https://alice.example.com/api/albums.json#album-alb-1'
    );
    expect(buildCanonicalUrl('https://alice.example.com', 'photos', 'ph-99')).toBe(
      'https://alice.example.com/api/albums.json#photo-ph-99'
    );
    expect(buildCanonicalUrl('https://alice.example.com', 'items', 'it-42')).toBe(
      'https://alice.example.com/api/items.json#item-it-42'
    );
  });

  it('signs JSON documents with Ed25519 and verifies tampering', () => {
    const { publicKeyPem, privateKeyPem } = generateIdentityKeyPair();
    const did = 'did:web:alice.example.com';
    const didDoc = buildDidDocument('https://alice.example.com', publicKeyPem, 'alice.bsky.social');
    expect(didDoc.id).toBe(did);

    const payload = {
      schemaVersion: '1.0.0',
      siteUrl: 'https://alice.example.com',
      did,
      title: 'Test Payload',
    };

    const signed = signDocument(payload, did, privateKeyPem);
    expect(signed.proof).toBeDefined();
    expect(verifyDocumentSignature(signed, publicKeyPem)).toBe(true);

    // Tamper with the signed document and verify signature fails
    const tampered = { ...signed, title: 'Modified Title' };
    expect(verifyDocumentSignature(tampered, publicKeyPem)).toBe(false);
  });

  it('round-trips webring:// deep link URIs for static site interactions', () => {
    const uri = buildWebringUri({
      action: 'like',
      targetUrl: 'https://alice.example.com/api/albums.json#photo-1',
      title: 'Misty Trail',
      authorName: 'Alice',
      authorUrl: 'https://alice.example.com',
      category: 'photo',
    });

    const parsed = parseWebringUri(uri);
    expect(parsed).toEqual({
      action: 'like',
      targetUrl: 'https://alice.example.com/api/albums.json#photo-1',
      title: 'Misty Trail',
      authorName: 'Alice',
      authorUrl: 'https://alice.example.com',
      mediaUrl: undefined,
      category: 'photo',
    });
  });
});

describe('Two-Peer Pull Federation, Static Site Generation & Endorsement Discovery', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-test-'));
  });

  afterEach(() => {
    if (fs.existsSync(tempRoot)) {
      removeTempDir(tempRoot);
    }
  });

  it('edits a published post in place: same address, friends get the new text, comments stay attached', async () => {
    const aliceDir = path.join(tempRoot, 'alice');
    const bobDir = path.join(tempRoot, 'bob');
    const aliceDb = new StudioDatabase(aliceDir, 'alice.sqlite');
    const bobDb = new StudioDatabase(bobDir, 'bob.sqlite');
    aliceDb.updateProfile({ siteUrl: 'https://alice.ring.test', displayName: 'Alice' });
    bobDb.updateProfile({ siteUrl: 'https://bob.ring.test', displayName: 'Bob' });

    const post = aliceDb.createItem({ type: 'post', commentary: 'Frist post!\nMore to come.' });
    expect(post.title).toBe('Frist post!');
    const aliceOut = path.join(aliceDir, 'out');
    const aliceGenerator = new StaticSiteGenerator(aliceDb);
    aliceGenerator.generateToDirectory(aliceOut);
    const publishedAt = new Date().toISOString();
    const fingerprint = aliceGenerator.contentFingerprint();

    // Bob syncs Alice and comments on the post
    await new RingCrawler(bobDb).crawlFriendSite('https://alice.ring.test', aliceOut);
    bobDb.createItem({ type: 'comment', targetUrl: post.canonicalUrl, targetAuthorName: 'Alice', commentary: 'Welcome!' });
    const bobOut = path.join(bobDir, 'out');
    new StaticSiteGenerator(bobDb).generateToDirectory(bobOut);

    await new Promise((r) => setTimeout(r, 5));
    const edited = aliceDb.updateItem(post.id, { commentary: 'First post!\nMore to come.', tags: ['hello', ' '] });
    expect(edited).toMatchObject({ id: post.id, canonicalUrl: post.canonicalUrl, createdAt: post.createdAt, title: 'First post!', tags: ['hello'] });
    expect(edited.updatedAt! > post.createdAt).toBe(true);
    expect(aliceDb.countChangesSince(publishedAt)).toBe(1);
    expect(aliceGenerator.contentFingerprint()).not.toBe(fingerprint);
    // A title the user typed is kept when only the text changes
    expect(aliceDb.updateItem(post.id, { title: 'Hello, ring' }).title).toBe('Hello, ring');
    expect(aliceDb.updateItem(post.id, { commentary: 'First post, edited again.' }).title).toBe('Hello, ring');

    aliceGenerator.generateToDirectory(aliceOut);
    const items = JSON.parse(fs.readFileSync(path.join(aliceOut, 'api/items.json'), 'utf8'));
    const didDoc = JSON.parse(fs.readFileSync(path.join(aliceOut, '.well-known/did.json'), 'utf8'));
    expect(verifyDocumentSignature(items, didDoc.verificationMethod[0].publicKeyPem)).toBe(true);
    expect(items.items[0]).toMatchObject({ id: post.id, commentary: 'First post, edited again.' });
    expect(items.items[0].updatedAt).toBeDefined();

    // Bob's next sync replaces his copy; Alice still sees Bob's comment on the same post
    await new RingCrawler(bobDb).crawlFriendSite('https://alice.ring.test', aliceOut);
    const inFeed = bobDb.getNetworkFeed().filter((f) => f.canonicalUrl === post.canonicalUrl);
    expect(inFeed).toHaveLength(1);
    expect(inFeed[0].commentary).toBe('First post, edited again.');
    await new RingCrawler(aliceDb).crawlFriendSite('https://bob.ring.test', bobOut);
    expect(aliceDb.getEndorsements().some((e) => e.type === 'comment' && e.targetCanonicalUrl === post.canonicalUrl)).toBe(true);
    aliceDb.close();
    bobDb.close();
  });

  it('exports Alice and Bob static JSON sites and indexes mutual likes/shares across the ring', async () => {
    const aliceDir = path.join(tempRoot, 'alice');
    const bobDir = path.join(tempRoot, 'bob');

    const aliceDb = new StudioDatabase(aliceDir, 'alice.sqlite');
    const bobDb = new StudioDatabase(bobDir, 'bob.sqlite');

    // 1. Configure Alice's profile & create a new photo in her album
    aliceDb.updateProfile({
      siteUrl: 'https://alice.ring.test',
      handle: 'alice.ring.test',
      displayName: 'Alice Wonderland',
    });
    const aliceAlbum = aliceDb.createAlbum({
      title: 'Botanical Glasshouse',
      description: 'Rare ferns and orchids',
      tags: ['botany', 'glasshouse'],
      postToFeed: true,
    });
    const alicePhoto = aliceDb.addPhotoToAlbum({
      albumId: aliceAlbum.id,
      url: 'https://alice.ring.test/media/fern.jpg',
      caption: 'Silver fern frond',
      tags: ['fern'],
    });

    const aliceOutDir = path.join(aliceDir, 'public_html');
    const aliceGenerator = new StaticSiteGenerator(aliceDb);
    const aliceGenResult = aliceGenerator.generateToDirectory(aliceOutDir);

    expect(aliceGenResult.filesWritten).toContain('.well-known/did.json');
    expect(aliceGenResult.filesWritten).toContain('api/manifest.json');
    expect(aliceGenResult.filesWritten).toContain('api/albums.json');
    expect(aliceGenResult.filesWritten).toContain('index.html');
    expect(aliceGenResult.filesWritten).toContain('.nojekyll');

    // Validate generated manifest on disk
    const manifestOnDisk = JSON.parse(
      fs.readFileSync(path.join(aliceOutDir, 'api/manifest.json'), 'utf8')
    );
    expect(() => WebringManifestSchema.parse(manifestOnDisk)).not.toThrow();

    // 2. Configure Bob's profile, crawl Alice's static JSON site, and like Alice's photo
    bobDb.updateProfile({
      siteUrl: 'https://bob.ring.test',
      handle: 'bob.ring.test',
      displayName: 'Bob Builder',
    });

    const bobCrawler = new RingCrawler(bobDb);
    const crawlAliceRes = await bobCrawler.crawlFriendSite('https://alice.ring.test', aliceOutDir);
    expect(crawlAliceRes.success).toBe(true);
    expect(crawlAliceRes.verifiedSignature).toBe(true);
    expect(crawlAliceRes.photosIndexed).toBeGreaterThan(0);

    // Bob's neighborhood feed now contains Alice's photo (in her album's card)
    const bobFeed = bobDb.getFeedAlbumPhotos(aliceAlbum.canonicalUrl);
    expect(bobFeed.some((f) => f.canonicalUrl === alicePhoto.canonicalUrl)).toBe(true);

    // Bob likes Alice's photo by referencing its canonicalUrl
    bobDb.createItem({
      type: 'like',
      title: 'Loved Alice’s Silver Fern Photo!',
      targetUrl: alicePhoto.canonicalUrl,
      targetAuthorName: 'Alice Wonderland',
      targetAuthorUrl: 'https://alice.ring.test',
      category: 'photo',
      commentary: 'Incredible detail on those fronds!',
      tags: ['botany', 'ring-love'],
    });

    const bobOutDir = path.join(bobDir, 'public_html');
    const bobGenerator = new StaticSiteGenerator(bobDb);
    bobGenerator.generateToDirectory(bobOutDir);

    // 3. Alice crawls Bob's static JSON site and automatically discovers Bob's endorsement!
    const aliceCrawler = new RingCrawler(aliceDb);
    const crawlBobRes = await aliceCrawler.crawlFriendSite('https://bob.ring.test', bobOutDir);
    expect(crawlBobRes.success).toBe(true);
    expect(crawlBobRes.verifiedSignature).toBe(true);
    expect(crawlBobRes.endorsementsFound).toBe(1);

    const aliceEndorsements = aliceDb.getEndorsements();
    expect(aliceEndorsements).toHaveLength(1);
    expect(aliceEndorsements[0].targetCanonicalUrl).toBe(alicePhoto.canonicalUrl);
    expect(aliceEndorsements[0].authorName).toBe('Bob Builder');
    expect(aliceEndorsements[0].verifiedSignature).toBe(true);

    aliceDb.close();
    bobDb.close();
  });

  it('protects the social graph by default: crawls private friends locally without leaking connections in static JSON or HTML', async () => {
    const aliceDir = path.join(tempRoot, 'alice-priv');
    const bobDir = path.join(tempRoot, 'bob-priv');
    const carolDir = path.join(tempRoot, 'carol-priv');

    const aliceDb = new StudioDatabase(aliceDir, 'alice.sqlite');
    const bobDb = new StudioDatabase(bobDir, 'bob.sqlite');

    bobDb.updateProfile({
      siteUrl: 'https://bob-secret.ring.test',
      handle: 'bob-secret.ring.test',
      displayName: 'Bob Secret',
    });
    const bobOutDir = path.join(bobDir, 'public_html');
    new StaticSiteGenerator(bobDb).generateToDirectory(bobOutDir);

    // Alice adds Bob (default visibility: 'private') and Carol (explicitly 'public')
    const bobFriend = aliceDb.addOrUpdateFriend({
      siteUrl: 'https://bob-secret.ring.test',
      displayName: 'Bob Secret',
      relationship: ['friend', 'kin', 'met'],
    });
    expect(bobFriend.visibility).toBe('private');

    const carolFriend = aliceDb.addOrUpdateFriend({
      siteUrl: 'https://carol-public.ring.test',
      displayName: 'Carol Public',
      relationship: ['friend', 'colleague'],
      visibility: 'public',
    });
    expect(carolFriend.visibility).toBe('public');

    // Alice crawls Bob's site into her local SQLite feed
    const aliceCrawler = new RingCrawler(aliceDb);
    const crawlRes = await aliceCrawler.crawlFriendSite('https://bob-secret.ring.test', bobOutDir);
    expect(crawlRes.success).toBe(true);
    // Crawling must preserve Bob's private visibility
    expect(
      aliceDb.getFriends().find((f) => f.siteUrl === 'https://bob-secret.ring.test')?.visibility
    ).toBe('private');

    // 1. Default export: publishFriendsList is false, publishWebringHub is false
    const aliceOutDir = path.join(aliceDir, 'public_html');
    const aliceGen = new StaticSiteGenerator(aliceDb);
    const defaultExport = aliceGen.generateToDirectory(aliceOutDir);

    expect(defaultExport.bundle.connections.friends).toHaveLength(0);
    expect(defaultExport.bundle.manifest.stats.friendCount).toBe(0);
    expect(fs.existsSync(path.join(aliceOutDir, 'api/webring-hub.json'))).toBe(false);

    const connectionsJsonRaw = fs.readFileSync(
      path.join(aliceOutDir, 'api/connections.json'),
      'utf8'
    );
    const indexHtmlRaw = fs.readFileSync(path.join(aliceOutDir, 'index.html'), 'utf8');
    expect(connectionsJsonRaw).not.toContain('bob-secret.ring.test');
    expect(connectionsJsonRaw).not.toContain('carol-public.ring.test');
    expect(indexHtmlRaw).not.toContain('bob-secret.ring.test');

    // 2. Enable publishFriendsList (with stripRelationshipTags: true by default)
    aliceDb.updateProfile({
      publishSettings: {
        publishFriendsList: true,
        stripRelationshipTags: true,
        redactItemSourceAuthors: true,
      },
    });
    const selectiveExport = aliceGen.generateToDirectory(aliceOutDir);

    // Only Carol (public) is exported; Bob (private) is still hidden!
    expect(selectiveExport.bundle.connections.friends).toHaveLength(1);
    expect(selectiveExport.bundle.connections.friends[0].siteUrl).toBe(
      'https://carol-public.ring.test'
    );
    // XFN relationship tags ('friend', 'colleague') are stripped from exported JSON
    expect(selectiveExport.bundle.connections.friends[0].relationship).toEqual([]);
    // Local SQLite still retains Carol's relationship tags
    expect(
      aliceDb.getFriends().find((f) => f.id === carolFriend.id)?.relationship
    ).toEqual(['friend', 'colleague']);

    // Redacted item source authors in exported items.json
    expect(
      selectiveExport.bundle.items.items.every(
        (i) => i.targetAuthorUrl === undefined && i.targetAuthorName === undefined
      )
    ).toBe(true);

    aliceDb.close();
    bobDb.close();
    if (fs.existsSync(carolDir)) {
      removeTempDir(carolDir);
    }
  });

  it('compartmentalizes multiple online personas with isolated SQLite DBs, Ed25519 keys, DIDs, and friend graphs', () => {
    const userDataDir = path.join(tempRoot, 'multi-persona-studio');
    const manager = new PersonaManager(userDataDir, { keyCipher: TEST_CIPHER });

    try {
      // 1. Default persona is initialized automatically
      const initialList = manager.listPersonas();
      expect(initialList.personas).toHaveLength(1);
      expect(initialList.personas[0].id).toBe('default');
      expect(initialList.personas[0].dbFileName).toBe('webring-studio.sqlite');

      const primaryCtx = manager.getActiveContext();
      const primaryProfile = primaryCtx.db.getProfile();
      primaryCtx.db.addOrUpdateFriend({
        siteUrl: 'https://primary-only-friend.test',
        displayName: 'Primary Circle Friend',
        visibility: 'private',
      });

      // 2. Create a second compartmentalized persona (e.g. a synth music alias on a subpath or separate domain)
      const secondCreated = manager.createPersona({
        label: 'Synth Alias',
        displayName: 'Nightowl Modular',
        siteUrl: 'https://user.github.io/nightowl',
        tagline: 'Late-night tape loops & Eurorack patches',
        theme: 'cyber-terminal',
      });
      const secondSummary = secondCreated.created;

      expect(secondSummary.id).not.toBe('default');
      expect(secondSummary.dbFileName).toMatch(/^persona-.*\.sqlite$/);
      expect(secondSummary.did).toBe('did:web:user.github.io:nightowl');
      expect(manager.getActivePersonaId()).toBe(secondSummary.id);

      const secondCtx = manager.getActiveContext();
      const secondProfile = secondCtx.db.getProfile();

      // 3. Verify strict cryptographic and social compartmentalization
      expect(secondProfile.publicKeyPem).not.toBe(primaryProfile.publicKeyPem);
      expect(secondProfile.did).not.toBe(primaryProfile.did);
      expect(secondCtx.db.getFriends()).toHaveLength(0);
      expect(secondCtx.db.getAlbums()).toHaveLength(0);
      expect(secondCtx.db.getItems()).toHaveLength(0);

      // Add an item and friend exclusively to Persona 2
      secondCtx.db.createItem({
        type: 'recommendation',
        title: 'Tape Loop Technique #4',
        targetUrl: 'https://synth.example.com/tape-loops',
        category: 'music',
        commentary: 'Essential cassette splice guide.',
        tags: ['modular', 'tape'],
      });

      // Export Persona 2 static site and verify subpath did.json + .well-known/did.json
      const persona2Out = path.join(tempRoot, 'out-persona-2');
      const gen2 = secondCtx.siteGenerator.generateToDirectory(persona2Out);
      expect(gen2.filesWritten).toContain('.well-known/did.json');
      expect(gen2.filesWritten).toContain('did.json');
      expect(gen2.bundle.didDocument.id).toBe('did:web:user.github.io:nightowl');

      // 4. Switch back to Persona 1 ('default') and confirm zero cross-contamination
      manager.switchPersona('default');
      expect(manager.getActivePersonaId()).toBe('default');
      const switchedBackCtx = manager.getActiveContext();
      expect(switchedBackCtx.db.getProfile().did).toBe(primaryProfile.did);
      expect(
        switchedBackCtx.db.getFriends().some((f) => f.siteUrl === 'https://primary-only-friend.test')
      ).toBe(true);
      expect(
        switchedBackCtx.db.getItems().some((i) => i.title === 'Tape Loop Technique #4')
      ).toBe(false);

      // Verify per-persona SFTP/FTP publishing credentials persistence & deletion
      switchedBackCtx.db.updateProfile({
        publishSettings: {
          ...switchedBackCtx.db.getProfile().publishSettings,
          protocol: 'sftp',
          host: 'sftp.primary-host.example',
          port: 2222,
          username: 'alex_admin',
          password: 'super-secret-sftp-password',
          remotePath: '/var/www/alex',
        },
      });
      expect(switchedBackCtx.db.getProfile().publishSettings.host).toBe('sftp.primary-host.example');
      // The profile only shows a placeholder; the real value is for the publisher
      expect(switchedBackCtx.db.getProfile().publishSettings.password).toBe(STORED_SECRET_PLACEHOLDER);
      expect(switchedBackCtx.db.getPublishCredentials().password).toBe('super-secret-sftp-password');

      // Persona 2's SFTP settings remain completely blank/isolated
      manager.switchPersona(secondSummary.id);
      expect(manager.getActiveContext().db.getProfile().publishSettings.host).toBe('');
      expect(manager.getActiveContext().db.getProfile().publishSettings.password).toBe('');

      // Switch back to Persona 1, confirm SFTP credentials persisted across persona switches, then clear them
      manager.switchPersona('default');
      expect(manager.getActiveContext().db.getProfile().publishSettings.host).toBe(
        'sftp.primary-host.example'
      );
      manager.getActiveContext().db.updateProfile({
        publishSettings: {
          ...manager.getActiveContext().db.getProfile().publishSettings,
          protocol: 'sftp',
          host: '',
          port: 22,
          username: '',
          password: '',
          remotePath: '/var/www/html',
        },
      });
      expect(manager.getActiveContext().db.getProfile().publishSettings.host).toBe('');
      expect(manager.getActiveContext().db.getProfile().publishSettings.password).toBe('');

      // 5. Rename and delete Persona 2
      const renamedList = manager.updatePersonaLabel(secondSummary.id, 'Underground Synth');
      expect(renamedList.personas.find((p) => p.id === secondSummary.id)?.label).toBe(
        'Underground Synth'
      );

      const delRes = manager.deletePersona(secondSummary.id);
      expect(delRes.personas).toHaveLength(1);
      expect(delRes.activePersonaId).toBe('default');

      // Primary persona cannot be deleted
      expect(() => manager.deletePersona('default')).toThrow();
    } finally {
      manager.closeAll();
    }
  });

  it('builds a local test export and serves it over a loopback HTTP preview server', async () => {
    const studioDir = path.join(tempRoot, 'preview-studio');
    const previewOutDir = path.join(tempRoot, 'preview-out');
    const db = new StudioDatabase(studioDir, 'preview.sqlite');
    const generator = new StaticSiteGenerator(db);
    const previewServer = new LocalPreviewServer();

    try {
      const res = await previewServer.runTestExportAndServe(generator, previewOutDir);
      expect(res.success).toBe(true);
      expect(res.port).toBeGreaterThan(0);
      expect(res.previewUrl).toBe(`http://127.0.0.1:${res.port}/`);
      expect(res.checks.hasIndexHtml).toBe(true);
      expect(res.checks.hasNoJekyll).toBe(true);
      expect(res.checks.hasDidJson).toBe(true);
      expect(res.checks.hasManifestJson).toBe(true);

      // Fetch the live served index.html and /api/manifest.json over HTTP
      const htmlResp = await fetch(res.previewUrl);
      expect(htmlResp.status).toBe(200);
      const htmlText = await htmlResp.text();
      expect(htmlText).toContain('window.__WEBRING_BUNDLE__');

      const manifestResp = await fetch(`${res.previewUrl}api/manifest.json`);
      expect(manifestResp.status).toBe(200);
      const manifestJson = await manifestResp.json();
      expect(() => WebringManifestSchema.parse(manifestJson)).not.toThrow();
    } finally {
      await previewServer.stop();
      db.close();
    }
  });

  it('publishes Wall Posts and federates threaded Comments across peer static sites', async () => {
    const aliceDir = path.join(tempRoot, 'alice-wall');
    const bobDir = path.join(tempRoot, 'bob-wall');
    const aliceDb = new StudioDatabase(aliceDir, 'alice.sqlite');
    const bobDb = new StudioDatabase(bobDir, 'bob.sqlite');

    try {
      aliceDb.updateProfile({
        siteUrl: 'https://alice-wall.ring.test',
        handle: 'alice-wall.ring.test',
        displayName: 'Alice Wall',
        publishSettings: {
          publishEndorsements: true,
          commentProvider: 'giscus',
          giscusRepo: 'alice/alice.github.io',
        },
      });

      // 1. Alice writes a Wall Post without needing to specify a title or external targetUrl
      const wallPost = aliceDb.createItem({
        type: 'post',
        commentary: 'Hello from my new static wall! Anyone up for a synth jam this weekend?',
        tags: ['wall', 'jam'],
      });
      expect(wallPost.type).toBe('post');
      expect(wallPost.targetUrl).toBe(wallPost.canonicalUrl);
      expect(wallPost.title).toContain('Hello from my new static wall!');

      const aliceOut = path.join(aliceDir, 'public_html');
      new StaticSiteGenerator(aliceDb).generateToDirectory(aliceOut);

      // 2. Bob crawls Alice's static site and sees her Wall Post in his Neighborhood Feed
      bobDb.updateProfile({
        siteUrl: 'https://bob-wall.ring.test',
        handle: 'bob-wall.ring.test',
        displayName: 'Bob Commenter',
      });
      const bobCrawler = new RingCrawler(bobDb);
      const crawlAlice = await bobCrawler.crawlFriendSite('https://alice-wall.ring.test', aliceOut);
      expect(crawlAlice.success).toBe(true);

      const bobFeed = bobDb.getNetworkFeed();
      const crawledPost = bobFeed.find((e) => e.canonicalUrl === wallPost.canonicalUrl);
      expect(crawledPost).toBeDefined();
      expect(crawledPost?.entryType).toBe('post');

      // 3. Bob replies with a Comment targeting Alice's Wall Post canonicalUrl
      const bobComment = bobDb.createItem({
        type: 'comment',
        targetUrl: wallPost.canonicalUrl,
        targetAuthorName: 'Alice Wall',
        targetAuthorUrl: 'https://alice-wall.ring.test',
        commentary: 'Count me in! Bringing my Eurorack case and tape delay.',
      });
      expect(bobComment.type).toBe('comment');

      const bobOut = path.join(bobDir, 'public_html');
      new StaticSiteGenerator(bobDb).generateToDirectory(bobOut);

      // 4. Alice crawls Bob's static site and discovers Bob's verified Comment on her Wall Post
      const aliceCrawler = new RingCrawler(aliceDb);
      const crawlBob = await aliceCrawler.crawlFriendSite('https://bob-wall.ring.test', bobOut);
      expect(crawlBob.success).toBe(true);
      expect(crawlBob.endorsementsFound).toBe(1);

      const aliceEndorsements = aliceDb.getEndorsements();
      expect(aliceEndorsements).toHaveLength(1);
      expect(aliceEndorsements[0].type).toBe('comment');
      expect(aliceEndorsements[0].commentary).toContain('Bringing my Eurorack case');

      // 5. Alice re-exports her site; her bundle includes both Bob's comment and her Giscus live-thread config
      const reExport = new StaticSiteGenerator(aliceDb).generateToDirectory(aliceOut);
      expect(reExport.bundle.profile.commentConfig?.provider).toBe('giscus');
      expect(reExport.bundle.profile.commentConfig?.giscusRepo).toBe('alice/alice.github.io');
      expect(reExport.bundle.connections.endorsements[0].commentary).toContain(
        'Bringing my Eurorack case'
      );
    } finally {
      aliceDb.close();
      bobDb.close();
    }
  });

  it('hardens static HTML against DOM XSS, verifies per-document Ed25519 signatures, and enforces TOFU key pinning', async () => {
    const aliceDir = path.join(tempRoot, 'alice-sec');
    const bobDir = path.join(tempRoot, 'bob-sec');
    const aliceDb = new StudioDatabase(aliceDir, 'alice.sqlite');
    const bobDb = new StudioDatabase(bobDir, 'bob.sqlite');

    try {
      // 1. FIX-01: Test DOM XSS & script breakout escaping in generated standalone index.html
      aliceDb.updateProfile({
        siteUrl: 'https://alice-sec.ring.test',
        handle: 'alice-sec.ring.test',
        displayName: 'Alice </script><script>window.__XSS=1</script>',
        bio: '<img src=x onerror="alert(1)">',
        customLinks: [{ label: 'Malicious Link', url: 'javascript:alert(1)' }],
      });
      const alicePost = aliceDb.createItem({
        type: 'post',
        title: 'Security Test Post <svg onload=alert(1)>',
        commentary: 'Testing HTML escaping in standalone bundle',
      });

      const aliceOut = path.join(aliceDir, 'public_html');
      new StaticSiteGenerator(aliceDb).generateToDirectory(aliceOut);
      const indexHtml = fs.readFileSync(path.join(aliceOut, 'index.html'), 'utf8');

      // Inline JSON script block must never contain literal </script>
      expect(indexHtml).not.toContain('</script><script>window.__XSS=1');
      expect(indexHtml).toContain('\\u003c/script\\u003e\\u003cscript\\u003ewindow.__XSS=1');
      expect(indexHtml).toContain('http-equiv="Content-Security-Policy"');
      expect(indexHtml).toContain('function esc(');
      expect(indexHtml).toContain('function safeUrl(');

      // 2. FIX-02 & FIX-04: Bob publishes a valid site and likes Alice's post; Alice crawls Bob (TOFU pins Bob's key)
      bobDb.updateProfile({
        siteUrl: 'https://bob-sec.ring.test',
        handle: 'bob-sec.ring.test',
        displayName: 'Bob Secure',
      });
      const bobAlbum = bobDb.createAlbum({ title: 'Verified Album', postToFeed: true });
      bobDb.addPhotoToAlbum({
        albumId: bobAlbum.id,
        url: 'https://bob-sec.ring.test/photo.jpg',
        caption: 'Authentic Photo',
      });
      bobDb.createItem({
        type: 'like',
        title: 'Liked Alice Post',
        targetUrl: alicePost.canonicalUrl,
        commentary: 'Legitimate signed endorsement!',
      });

      const bobOut = path.join(bobDir, 'public_html');
      new StaticSiteGenerator(bobDb).generateToDirectory(bobOut);

      const aliceCrawler = new RingCrawler(aliceDb);
      const firstCrawl = await aliceCrawler.crawlFriendSite('https://bob-sec.ring.test', bobOut);
      expect(firstCrawl.success).toBe(true);
      expect(firstCrawl.verifiedSignature).toBe(true);
      expect(firstCrawl.keyChangedWarning).toBe(false);

      // Confirm Bob's Ed25519 public key is now TOFU-pinned in Alice's database
      const bobFriendAfterFirst = aliceDb
        .getFriends()
        .find((f) => f.siteUrl === 'https://bob-sec.ring.test');
      expect(bobFriendAfterFirst?.keyStatus).toBe('pinned');
      expect(bobFriendAfterFirst?.pinnedPublicKeyPem).toContain('BEGIN PUBLIC KEY');
      const originalPinnedKey = bobFriendAfterFirst!.pinnedPublicKeyPem;

      // 3. FIX-02: Tamper ONLY with Bob's api/items.json on disk while leaving api/profile.json & api/albums.json valid
      const itemsJsonPath = path.join(bobOut, 'api/items.json');
      const rawItemsDoc = JSON.parse(fs.readFileSync(itemsJsonPath, 'utf8'));
      rawItemsDoc.items[0].commentary = 'TAMPERED UNSIGNED COMMENTARY!';
      fs.writeFileSync(itemsJsonPath, JSON.stringify(rawItemsDoc, null, 2), 'utf8');

      const tamperedCrawl = await aliceCrawler.crawlFriendSite('https://bob-sec.ring.test', bobOut);
      expect(tamperedCrawl.success).toBe(true);
      // Overall crawl signature verification must fail because items.json was tampered with
      expect(tamperedCrawl.verifiedSignature).toBe(false);

      // Photos from untampered albums.json remain verified. The tampered items.json is unverified, so it
      // can't overwrite the verified copies already stored: the original post and endorsement stay.
      const feedAfterTamper = aliceDb.getNetworkFeed();
      const photoEntry = aliceDb.getFeedAlbumPhotos(bobAlbum.canonicalUrl)[0];
      const itemEntry = feedAfterTamper.find((e) => e.entryType === 'like');
      expect(photoEntry?.verifiedSignature).toBe(true);
      expect(itemEntry?.verifiedSignature).toBe(true);
      expect(itemEntry?.commentary).not.toContain('TAMPERED');
      expect(JSON.stringify(aliceDb.getNetworkFeed())).not.toContain('TAMPERED');
      expect(aliceDb.getEndorsements()[0]?.verifiedSignature).toBe(true);

      // 4. FIX-04: Simulate domain hijack / key swap on Bob's site with a rogue Ed25519 keypair
      const rogueDir = path.join(tempRoot, 'bob-rogue');
      const rogueDb = new StudioDatabase(rogueDir, 'rogue.sqlite');
      rogueDb.updateProfile({
        siteUrl: 'https://bob-sec.ring.test',
        handle: 'bob-sec.ring.test',
        displayName: 'Bob Hijacked',
      });
      rogueDb.createItem({
        type: 'like',
        title: 'Forged Like by Attacker',
        targetUrl: alicePost.canonicalUrl,
        commentary: 'Signed with attacker key after domain takeover',
      });
      const rogueOut = path.join(rogueDir, 'public_html');
      new StaticSiteGenerator(rogueDb).generateToDirectory(rogueOut);

      // Alice crawls Bob's URL (now serving rogueOut signed by a different keypair)
      const hijackCrawl = await aliceCrawler.crawlFriendSite('https://bob-sec.ring.test', rogueOut);
      expect(hijackCrawl.success).toBe(true);
      expect(hijackCrawl.keyChangedWarning).toBe(true);
      expect(hijackCrawl.verifiedSignature).toBe(false);

      const bobFriendAfterHijack = aliceDb
        .getFriends()
        .find((f) => f.siteUrl === 'https://bob-sec.ring.test');
      expect(bobFriendAfterHijack?.keyStatus).toBe('changed');
      // Original pinned key must NOT be overwritten by the attacker's key
      expect(bobFriendAfterHijack?.pinnedPublicKeyPem).toBe(originalPinnedKey);

      rogueDb.close();
    } finally {
      aliceDb.close();
      bobDb.close();
    }
  });

  it('exposes a full Model Context Protocol (MCP) JSON-RPC 2.0 & Loopback HTTP interface for autonomous agent management', async () => {
    const studioDataDir = path.join(tempRoot, 'mcp-studio');
    const peerDataDir = path.join(tempRoot, 'mcp-peer');
    const manager = new PersonaManager(studioDataDir);
    const mcpServer = new WebringMcpServer(manager, studioDataDir);
    mcpServer.setReadOnlyMode(false);
    mcpServer.setRequireConfirmation(false);
    const httpServer = new McpHttpServer(mcpServer);
    const peerDb = new StudioDatabase(peerDataDir, 'peer.sqlite');

    try {
      // 1. Test MCP initialize, tools/list, resources/list, prompts/list
      const initRes = await mcpServer.handleJsonRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
      });
      expect(initRes?.result).toBeDefined();

      const toolsRes = await mcpServer.handleJsonRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      });
      const tools = (toolsRes?.result as { tools: Array<{ name: string }> }).tools;
      expect(tools.length).toBeGreaterThanOrEqual(21);
      expect(tools.some((t) => t.name === 'webring_create_post')).toBe(true);
      expect(tools.some((t) => t.name === 'webring_crawl_friend')).toBe(true);

      // 2. Agent creates a new persona via MCP tool call
      const createPersonaRes = await mcpServer.executeToolCall('webring_create_persona', {
        label: 'Agent Managed Persona',
        displayName: 'AutoBot Indie',
        siteUrl: 'https://autobot.indiering.test',
        theme: 'cyber-terminal',
      });
      expect(createPersonaRes.isError).toBeUndefined();
      const createdPersonaId = (
        createPersonaRes.data as { created: { id: string } }
      ).created.id;
      expect(manager.getActivePersonaId()).toBe(createdPersonaId);

      // 3. Agent publishes a Wall Post via MCP
      const createPostRes = await mcpServer.executeToolCall('webring_create_post', {
        commentary: 'Hello from my autonomous MCP agent! Managing my webring via JSON-RPC.',
        tags: ['mcp', 'agent', 'webring'],
      });
      expect(createPostRes.isError).toBeUndefined();

      // 4. Set up a peer site on disk and have the Agent crawl the peer and post a comment via MCP
      peerDb.updateProfile({
        siteUrl: 'https://friend-peer.ring.test',
        handle: 'friend-peer.ring.test',
        displayName: 'Peer Friend',
      });
      const peerPost = peerDb.createItem({
        type: 'post',
        commentary: 'Anyone automating their IndieWeb studio with MCP agents?',
      });
      const peerOutDir = path.join(peerDataDir, 'public_html');
      new StaticSiteGenerator(peerDb).generateToDirectory(peerOutDir);

      // Agents can't read a local folder as a friend's site (phase 7); the app syncs it here
      const refused = await mcpServer.executeToolCall('webring_crawl_friend', {
        siteUrl: 'https://friend-peer.ring.test',
        localDirOverride: peerOutDir,
      });
      expect(refused.isError).toBe(true);
      expect(refused.content[0].text).toMatch(/localDirOverride is not available to agents/);
      const crawlRes = await manager
        .getActiveContext()
        .ringCrawler.crawlFriendSite('https://friend-peer.ring.test', peerOutDir);
      expect(crawlRes.verifiedSignature).toBe(true);

      // Agent reads Neighborhood Feed via MCP and replies to Peer Friend's post
      const feedRes = await mcpServer.executeToolCall('webring_get_neighborhood_feed', {
        entryType: 'post',
        verifiedOnly: true,
      });
      const feedEntries = (feedRes.data as { entries: Array<{ canonicalUrl: string }> }).entries;
      expect(feedEntries.some((e) => e.canonicalUrl === peerPost.canonicalUrl)).toBe(true);

      await mcpServer.executeToolCall('webring_interact_with_url', {
        type: 'comment',
        targetUrl: peerPost.canonicalUrl,
        targetAuthorName: 'Peer Friend',
        targetAuthorUrl: 'https://friend-peer.ring.test',
        commentary: 'Yes! Replying right now via webring_interact_with_url over MCP!',
      });

      // 5. Agent exports the signed static site via MCP and verifies over Loopback HTTP /mcp endpoint
      // The export folder is chosen in the app (saved here); MCP can't pick another one
      const exportOutDir = path.join(tempRoot, 'mcp-exported-site');
      const studioDb = manager.getActiveContext().db;
      studioDb.updateProfile({ publishSettings: { ...studioDb.getProfile().publishSettings, exportPath: exportOutDir } });
      const elsewhere = path.join(tempRoot, 'agent-chosen-folder');
      const exportRes = await mcpServer.executeToolCall('webring_export_static_site', { targetDir: elsewhere });
      expect((exportRes.data as { success: boolean }).success).toBe(true);
      expect((exportRes.data as { ignoredTargetDir?: string }).ignoredTargetDir).toBe(elsewhere);
      expect(fs.existsSync(path.join(exportOutDir, 'index.html'))).toBe(true);
      expect(fs.existsSync(elsewhere)).toBe(false);

      const httpStatus = await httpServer.start(0);
      expect(httpStatus.running).toBe(true);
      expect(httpStatus.port).toBeGreaterThan(0);

      const bearer = { Authorization: `Bearer ${httpStatus.accessToken}` };
      const httpRpcResp = await fetch(httpStatus.endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...bearer },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'resources/read',
          params: { uri: 'webring://active/bundle' },
        }),
      });
      expect(httpRpcResp.status).toBe(200);
      const httpRpcJson = (await httpRpcResp.json()) as {
        result: { contents: Array<{ text: string }> };
      };
      const bundleFromResource = JSON.parse(httpRpcJson.result.contents[0].text);
      expect(bundleFromResource.profile.displayName).toBe('AutoBot Indie');
      expect(bundleFromResource.items.items).toHaveLength(2); // 1 wall post + 1 comment
      expect(httpRpcResp.headers.get('access-control-allow-origin')).toBeNull();

      // Browser-style requests are refused before any tool runs
      const rawPost = (headers: Record<string, string>) =>
        new Promise<number>((resolve, reject) => {
          const body = JSON.stringify({
            jsonrpc: '2.0',
            id: 100,
            method: 'tools/call',
            params: { name: 'webring_create_post', arguments: { commentary: 'Injected by a web page' } },
          });
          const req = http.request(
            { host: '127.0.0.1', port: httpStatus.port, path: '/mcp', method: 'POST', headers },
            (res) => {
              res.resume();
              resolve(res.statusCode || 0);
            }
          );
          req.on('error', reject);
          req.end(body);
        });
      const loopbackHost = `127.0.0.1:${httpStatus.port}`;
      expect(
        await rawPost({ Host: loopbackHost, 'Content-Type': 'application/json', Origin: 'https://evil.example' })
      ).toBe(401);
      expect(await rawPost({ Host: loopbackHost, 'Content-Type': 'text/plain' })).toBe(415);
      expect(await rawPost({ Host: 'evil.example', 'Content-Type': 'application/json' })).toBe(403);
      expect(manager.getActiveContext().db.getItems()).toHaveLength(2);

      // An Electron-style client holding the token is allowed, with CORS for its origin
      const electronOrigin = 'app://mcp-client';
      const preflight = await fetch(httpStatus.endpointUrl, {
        method: 'OPTIONS',
        headers: { Origin: electronOrigin, 'Access-Control-Request-Headers': 'authorization,content-type' },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe(electronOrigin);
      expect(preflight.headers.get('access-control-allow-headers')).toMatch(/Authorization/);
      const tokenResp = await fetch(httpStatus.endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: electronOrigin, ...bearer },
        body: JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'tools/list' }),
      });
      expect(tokenResp.status).toBe(200);
      expect(tokenResp.headers.get('access-control-allow-origin')).toBe(electronOrigin);
      const wrongToken = await fetch(httpStatus.endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: electronOrigin, Authorization: 'Bearer nope' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'tools/list' }),
      });
      expect(wrongToken.status).toBe(401);

      // The token is accepted only in the header: in the URL it's refused (phase 7)
      const inUrl = await fetch(`${httpStatus.endpointUrl}?token=${httpStatus.accessToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 103, method: 'tools/list' }),
      });
      expect(inUrl.status).toBe(401);

      // The SSE handshake's message URL carries no token; the client keeps sending its header
      const sseController = new AbortController();
      const sseResp = await fetch(httpStatus.sseUrl, {
        headers: { Origin: electronOrigin, ...bearer },
        signal: sseController.signal,
      });
      const firstChunk = new TextDecoder().decode((await sseResp.body!.getReader().read()).value);
      sseController.abort();
      expect(firstChunk).toContain('/mcp/message');
      expect(firstChunk).not.toContain('token');

      // Unauthenticated requests (even without Origin) are refused on all routes
      const unauthHealth = await fetch(`http://127.0.0.1:${httpStatus.port}/mcp/health`);
      expect(unauthHealth.status).toBe(401);
      const unauthPost = await rawPost({ Host: loopbackHost, 'Content-Type': 'application/json' });
      expect(unauthPost).toBe(401);
      const authHealth = await (
        await fetch(`http://127.0.0.1:${httpStatus.port}/mcp/health`, { headers: bearer })
      ).text();
      expect(authHealth).not.toContain('accessToken');
      expect(authHealth).not.toContain(httpStatus.accessToken!);
    } finally {
      await httpServer.stop();
      peerDb.close();
      manager.closeAll();
    }
  });

  it('supports optional Google Analytics (GA4) and Google AdSense add-ons with dynamic CSP, /ads.txt generation, and MCP control', async () => {
    const studioDataDir = path.join(tempRoot, 'addons-studio');
    const outDir = path.join(tempRoot, 'addons-out');
    const manager = new PersonaManager(studioDataDir);
    const mcpServer = new WebringMcpServer(manager, studioDataDir);

    try {
      // 1. Default export (both add-ons disabled): zero Google scripts in CSP or HTML, and no ads.txt
      const ctx = manager.getActiveContext();
      const defaultGen = ctx.siteGenerator.generateToDirectory(outDir);
      const defaultHtml = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
      expect(defaultGen.filesWritten).not.toContain('ads.txt');
      expect(fs.existsSync(path.join(outDir, 'ads.txt'))).toBe(false);
      expect(defaultHtml).not.toContain('googletagmanager.com');
      expect(defaultHtml).not.toContain('googlesyndication.com');

      // 2. Phase 1: Configure Google Analytics (GA4) Add-On via MCP
      const badGaRes = await mcpServer.executeToolCall('webring_configure_analytics_addon', {
        enabled: true,
        measurementId: '<script>evil</script>',
      });
      expect(badGaRes.isError).toBe(true);

      const gaRes = await mcpServer.executeToolCall('webring_configure_analytics_addon', {
        enabled: true,
        measurementId: 'G-98765ABCDE',
        respectDoNotTrack: true,
        anonymizeIp: true,
        trackRingInteractions: true,
      });
      expect(gaRes.isError).toBeUndefined();

      ctx.siteGenerator.generateToDirectory(outDir);
      const htmlWithGa = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
      expect(htmlWithGa).toContain(
        'https://www.googletagmanager.com/gtag/js?id=G-98765ABCDE'
      );
      expect(htmlWithGa).toContain("gtag('config', 'G-98765ABCDE'");
      expect(htmlWithGa).toContain('webring_interact');

      // 3. Phase 2: Configure Google AdSense Add-On via MCP (with Auto Ads, /ads.txt, and Ad Slots)
      const adsRes = await mcpServer.executeToolCall('webring_configure_ads_addon', {
        enabled: true,
        publisherId: 'pub-1234567890123456', // Automatically normalized to ca-pub-1234567890123456
        enableAutoAds: true,
        generateAdsTxt: true,
        headerSlotId: '1111122222',
        inFeedSlotId: '3333344444',
        footerSlotId: '5555566666',
      });
      expect(adsRes.isError).toBeUndefined();

      const adsGen = ctx.siteGenerator.generateToDirectory(outDir);
      expect(adsGen.filesWritten).toContain('ads.txt');
      const adsTxtContent = fs.readFileSync(path.join(outDir, 'ads.txt'), 'utf8');
      expect(adsTxtContent.trim()).toBe(
        'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0'
      );

      const htmlWithAds = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
      expect(htmlWithAds).toContain(
        'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1234567890123456'
      );
      expect(htmlWithAds).toContain('1111122222');
      expect(htmlWithAds).toContain('3333344444');
      expect(htmlWithAds).toContain('5555566666');

      // Verify .htaccess is generated for subdirectory DirectoryIndex and JSON CORS
      expect(adsGen.filesWritten).toContain('.htaccess');
      const htaccess = fs.readFileSync(path.join(outDir, '.htaccess'), 'utf8');
      expect(htaccess).toContain('DirectoryIndex index.html');
      // Pages and JSON are rechecked on each visit so a new publish shows up right away
      expect(htaccess).toMatch(/<FilesMatch "\\\.\(html\|json\)\$">\s*Header set Cache-Control "no-cache"/);

      // The page revalidates live JSON and keeps the embedded copy when the fetched one is older
      expect(htmlWithAds).toContain("fetch(url, { cache: 'no-cache' })");
      expect(htmlWithAds).toContain("live('./api/items.json', data.items)");
      expect(htmlWithAds).toContain('fetchedAt < embeddedAt');
      expect(htmlWithAds).not.toMatch(/fetch\('\.\/api\/[a-z]+\.json'\)/);

      // Verify all inline <script> blocks in index.html are 100% syntactically valid JavaScript
      const scriptBlocks = Array.from(
        htmlWithAds.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)
      );
      expect(scriptBlocks.length).toBeGreaterThanOrEqual(2);
      for (const match of scriptBlocks) {
        expect(() => new Function(match[1])).not.toThrow();
      }

      // Inspect add-ons via webring_get_addons MCP tool
      const getAddonsRes = await mcpServer.executeToolCall('webring_get_addons', {});
      const addonsData = getAddonsRes.data as {
        analyticsAddon: { enabled: boolean; measurementId: string };
        adsAddon: { enabled: boolean; publisherId: string };
      };
      expect(addonsData.analyticsAddon.enabled).toBe(true);
      expect(addonsData.analyticsAddon.measurementId).toBe('G-98765ABCDE');
      expect(addonsData.adsAddon.enabled).toBe(true);
      expect(addonsData.adsAddon.publisherId).toBe('ca-pub-1234567890123456');

      // 4. Clear both add-ons via MCP and verify /ads.txt and Google scripts are removed on re-export
      await mcpServer.executeToolCall('webring_configure_analytics_addon', { clear: true });
      await mcpServer.executeToolCall('webring_configure_ads_addon', { clear: true });

      const cleanGen = ctx.siteGenerator.generateToDirectory(outDir);
      expect(cleanGen.filesWritten).not.toContain('ads.txt');
      expect(fs.existsSync(path.join(outDir, 'ads.txt'))).toBe(false);
      const htmlCleaned = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
      expect(htmlCleaned).not.toContain('G-98765ABCDE');
      expect(htmlCleaned).not.toContain('ca-pub-1234567890123456');
    } finally {
      manager.closeAll();
    }
  });
});

describe('Feed Integrity, Moderation & Publish Snapshot', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-curation-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  const makeSite = (name: string) => {
    const dir = path.join(tempRoot, name);
    const db = new StudioDatabase(dir, `${name}.sqlite`);
    const siteUrl = `https://${name}.ring.test`;
    db.updateProfile({ siteUrl, handle: `${name}.ring.test`, displayName: name });
    const outDir = path.join(dir, 'public_html');
    const publish = () => new StaticSiteGenerator(db).generateToDirectory(outDir);
    return { db, siteUrl, outDir, publish };
  };

  it('rejects entries whose canonical URL points at another friend’s site', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    const mallory = makeSite('mallory');
    try {
      const carolPost = carol.db.createItem({ type: 'post', title: 'Carol original', commentary: 'real' });
      carol.publish();
      await new RingCrawler(alice.db).crawlFriendSite(carol.siteUrl, carol.outDir);

      // Mallory publishes a validly signed items.json claiming Carol's canonical URL
      mallory.db.createItem({ type: 'post', title: 'Spoofed', commentary: 'fake' });
      mallory.publish();
      const itemsPath = path.join(mallory.outDir, 'api/items.json');
      const { proof: _proof, ...itemsDoc } = JSON.parse(fs.readFileSync(itemsPath, 'utf8'));
      itemsDoc.items[0].canonicalUrl = carolPost.canonicalUrl;
      republishDocument(mallory.outDir, 'api/items.json', 'items', itemsDoc, mallory.siteUrl, mallory.db.getKeys().privateKeyPem);

      const res = await new RingCrawler(alice.db).crawlFriendSite(mallory.siteUrl, mallory.outDir);
      expect(res.success).toBe(true);
      expect(res.entriesRejected).toBe(1);

      const carolEntry = alice.db.getNetworkFeed().find((e) => e.canonicalUrl === carolPost.canonicalUrl);
      expect(carolEntry?.title).toBe('Carol original');
      expect(carolEntry?.friendSiteUrl).toBe(carol.siteUrl);
    } finally {
      alice.db.close();
      carol.db.close();
      mallory.db.close();
    }
  });

  it('prunes items a friend deleted, but never on a failed or unverified fetch', async () => {
    const alice = makeSite('alice');
    const bob = makeSite('bob');
    try {
      const keep = bob.db.createItem({ type: 'post', title: 'Keep me', commentary: '' });
      const drop = bob.db.createItem({ type: 'post', title: 'Delete me', commentary: '' });
      bob.publish();
      const crawler = new RingCrawler(alice.db);
      await crawler.crawlFriendSite(bob.siteUrl, bob.outDir);
      expect(alice.db.getNetworkFeed()).toHaveLength(2);

      bob.db.deleteItem(drop.id);
      bob.publish();

      // Tampered (unverified) items.json must not delete anything
      const itemsPath = path.join(bob.outDir, 'api/items.json');
      const original = fs.readFileSync(itemsPath, 'utf8');
      const tampered = JSON.parse(original);
      tampered.items = [];
      fs.writeFileSync(itemsPath, JSON.stringify(tampered));
      const tamperedRes = await crawler.crawlFriendSite(bob.siteUrl, bob.outDir);
      expect(tamperedRes.entriesPruned).toBe(0);
      expect(alice.db.getNetworkFeed()).toHaveLength(2);

      // Missing items.json must not delete anything either
      fs.rmSync(itemsPath);
      await crawler.crawlFriendSite(bob.siteUrl, bob.outDir);
      expect(alice.db.getNetworkFeed()).toHaveLength(2);

      fs.writeFileSync(itemsPath, original);
      const res = await crawler.crawlFriendSite(bob.siteUrl, bob.outDir);
      expect(res.entriesPruned).toBe(1);
      expect(alice.db.getNetworkFeed().map((e) => e.canonicalUrl)).toEqual([keep.canonicalUrl]);
    } finally {
      alice.db.close();
      bob.db.close();
    }
  });

  it('deleting a friend removes their feed entries and endorsements', async () => {
    const alice = makeSite('alice');
    const bob = makeSite('bob');
    try {
      const alicePost = alice.db.createItem({ type: 'post', title: 'Hello', commentary: '' });
      bob.db.createItem({ type: 'like', title: 'Nice', targetUrl: alicePost.canonicalUrl, commentary: '' });
      bob.publish();
      await new RingCrawler(alice.db).crawlFriendSite(bob.siteUrl, bob.outDir);
      expect(alice.db.getNetworkFeed().length).toBeGreaterThan(0);
      expect(alice.db.getEndorsements()).toHaveLength(1);

      const bobFriend = alice.db.getFriends().find((f) => f.siteUrl === bob.siteUrl)!;
      expect(bobFriend.lastCrawledAt).toBeTruthy();
      alice.db.deleteFriend(bobFriend.id);

      expect(alice.db.getNetworkFeed()).toHaveLength(0);
      expect(alice.db.getEndorsements()).toHaveLength(0);
    } finally {
      alice.db.close();
      bob.db.close();
    }
  });

  it('mute hides from the feed only; block also drops endorsements from the export and skips crawling', async () => {
    const alice = makeSite('alice');
    const bob = makeSite('bob');
    try {
      alice.db.updateProfile({ publishSettings: { publishEndorsements: true } });
      const alicePost = alice.db.createItem({ type: 'post', title: 'Hello', commentary: '' });
      bob.db.createItem({ type: 'like', title: 'Nice', targetUrl: alicePost.canonicalUrl, commentary: '' });
      bob.publish();
      const crawler = new RingCrawler(alice.db);
      await crawler.crawlFriendSite(bob.siteUrl, bob.outDir);

      alice.db.setModeration(bob.siteUrl, 'mute');
      const mutedFeed = alice.db.getCuratedNetworkFeed();
      expect(mutedFeed.entries).toHaveLength(0);
      expect(mutedFeed.excluded.muted).toBeGreaterThan(0);
      expect(alice.db.buildSignedSiteBundle().connections.endorsements).toHaveLength(1);

      alice.db.setModeration(bob.siteUrl, 'block');
      expect(alice.db.getCuratedNetworkFeed().excluded.blocked).toBeGreaterThan(0);
      expect(alice.db.buildSignedSiteBundle().connections.endorsements).toHaveLength(0);
      const blockedCrawl = await crawler.crawlFriendSite(bob.siteUrl, bob.outDir);
      expect(blockedCrawl.blocked).toBe(true);
      expect(blockedCrawl.success).toBe(false);

      alice.db.setModeration(bob.siteUrl, null);
      expect(alice.db.getModeration()).toHaveLength(0);
      expect(alice.db.buildSignedSiteBundle().connections.endorsements).toHaveLength(1);
    } finally {
      alice.db.close();
      bob.db.close();
    }
  });

  it('never publishes unverified endorsements', () => {
    const alice = makeSite('alice');
    try {
      alice.db.updateProfile({ publishSettings: { publishEndorsements: true } });
      const alicePost = alice.db.createItem({ type: 'post', title: 'Hello', commentary: '' });
      alice.db.upsertEndorsement({
        targetCanonicalUrl: alicePost.canonicalUrl,
        authorSiteUrl: 'https://unknown.ring.test',
        authorName: 'Unknown',
        authorAvatarUrl: '',
        type: 'like',
        commentary: '',
        sourceItemUrl: 'https://unknown.ring.test/api/items.json#item-1',
        createdAt: new Date().toISOString(),
        verifiedSignature: false,
      });
      expect(alice.db.getCuratedEndorsements().entries).toHaveLength(1);
      expect(alice.db.getCuratedEndorsements({ forExport: true }).excluded.unverified).toBe(1);
      expect(alice.db.buildSignedSiteBundle().connections.endorsements).toHaveLength(0);
    } finally {
      alice.db.close();
    }
  });

  it('records when the site was last published and counts changes since', async () => {
    const alice = makeSite('alice');
    try {
      expect(alice.db.getProfile().publishSettings.lastPublishedAt).toBeUndefined();
      const res = new SitePublisher(new StaticSiteGenerator(alice.db)).publishToLocalDirectory(alice.outDir);
      expect(res.success).toBe(true);

      const settings = alice.db.getProfile().publishSettings;
      expect(settings.lastPublishedAt).toBeTruthy();
      expect(settings.lastPublishedCounts?.endorsementCount).toBe(0);
      expect(alice.db.countChangesSince(settings.lastPublishedAt)).toBe(0);

      await new Promise((r) => setTimeout(r, 5));
      alice.db.createItem({ type: 'post', title: 'After publish', commentary: '' });
      expect(alice.db.countChangesSince(settings.lastPublishedAt)).toBe(1);
    } finally {
      alice.db.close();
    }
  });
});

describe('Private Key Encryption at Rest', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-keyvault-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  // Stand-in for Electron safeStorage: reversible, and obviously not plaintext
  const fakeCipher: KeyCipher = {
    isAvailable: () => true,
    encrypt: (plainText) => Buffer.from(plainText, 'utf8').reverse(),
    decrypt: (cipherText) => Buffer.from(cipherText).reverse().toString('utf8'),
  };

  const readStoredKey = (dbFile: string): string => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite');
    const raw = new DatabaseSync(dbFile);
    const row = raw.prepare('SELECT private_key_pem FROM profile WHERE id = 1').get() as {
      private_key_pem: string;
    };
    raw.close();
    return row.private_key_pem;
  };

  it('migrates a plaintext key to encrypted storage and still signs', () => {
    const plainDb = new StudioDatabase(tempRoot, 'p.sqlite');
    const originalKey = plainDb.getKeys().privateKeyPem;
    plainDb.close();
    expect(readStoredKey(path.join(tempRoot, 'p.sqlite'))).toContain('BEGIN PRIVATE KEY');

    const sealedDb = new StudioDatabase(tempRoot, 'p.sqlite', { keyCipher: fakeCipher });
    expect(readStoredKey(path.join(tempRoot, 'p.sqlite'))).toMatch(/^enc:v1:/);
    expect(sealedDb.getKeys().privateKeyPem).toBe(originalKey);
    const bundle = sealedDb.buildSignedSiteBundle();
    expect(verifyDocumentSignature(bundle.profile, sealedDb.getKeys().publicKeyPem)).toBe(true);
    sealedDb.close();
  });

  it('seals publishing credentials, never returns them from getProfile, and keeps them through the form', () => {
    // An older install stored them in plaintext
    const legacy = new StudioDatabase(tempRoot, 'creds.sqlite');
    legacy.updateProfile({ publishSettings: { password: 'sftp-secret', githubToken: 'ghp_legacy' } }, { allowPlaintext: true });
    legacy.close();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite');
    const readStored = () => {
      const raw = new DatabaseSync(path.join(tempRoot, 'creds.sqlite'));
      const row = raw.prepare('SELECT publish_settings_json FROM profile WHERE id = 1').get() as {
        publish_settings_json: string;
      };
      raw.close();
      return JSON.parse(row.publish_settings_json);
    };
    expect(readStored().password).toBe('sftp-secret');

    const db = new StudioDatabase(tempRoot, 'creds.sqlite', { keyCipher: fakeCipher });
    try {
      // Sealed on open, masked on read, readable only via getPublishCredentials
      expect(readStored().password).toMatch(/^enc:v1:/);
      expect(readStored().githubToken).toMatch(/^enc:v1:/);
      const shown = db.getProfile().publishSettings;
      expect(shown.password).toBe(STORED_SECRET_PLACEHOLDER);
      expect(shown.githubToken).toBe(STORED_SECRET_PLACEHOLDER);
      expect(db.getPublishCredentials()).toMatchObject({ password: 'sftp-secret', githubToken: 'ghp_legacy' });

      // Saving the form as shown (placeholders) keeps the stored values
      db.updateProfile({ publishSettings: { ...shown, host: 'example.org' } });
      expect(db.getPublishCredentials()).toMatchObject({ password: 'sftp-secret', githubToken: 'ghp_legacy' });
      expect(db.withStoredCredentials(db.getProfile().publishSettings).password).toBe('sftp-secret');

      // A new value replaces (sealed); '' clears
      db.updateProfile({ publishSettings: { githubToken: 'ghp_new' } });
      expect(readStored().githubToken).toMatch(/^enc:v1:/);
      expect(db.getPublishCredentials().githubToken).toBe('ghp_new');
      db.updateProfile({ publishSettings: { password: '' } });
      expect(db.getPublishCredentials().password).toBe('');
      expect(db.getProfile().publishSettings.password).toBe('');

      // Nothing secret reaches the published site
      const out = path.join(tempRoot, 'creds-out');
      new StaticSiteGenerator(db).generateToDirectory(out);
      const published = fs
        .readdirSync(path.join(out, 'api'))
        .map((f) => fs.readFileSync(path.join(out, 'api', f), 'utf8'))
        .join('\n');
      expect(published).not.toContain('ghp_new');
    } finally {
      db.close();
    }

    // Outside the app the profile still reads fine, but the credentials can't be opened
    const cli = new StudioDatabase(tempRoot, 'creds.sqlite');
    try {
      expect(cli.getProfile().publishSettings.githubToken).toBe(STORED_SECRET_PLACEHOLDER);
      expect(() => cli.getPublishCredentials()).toThrow(KeyVaultUnavailableError);
    } finally {
      cli.close();
    }
  });

  it('fails cleanly when signing without the keychain (stdio MCP CLI)', () => {
    new StudioDatabase(tempRoot, 'c.sqlite', { keyCipher: fakeCipher }).close();

    const cliDb = new StudioDatabase(tempRoot, 'c.sqlite');
    expect(cliDb.getProfile().displayName).toBeTruthy();
    expect(() => cliDb.buildSignedSiteBundle()).toThrow(KeyVaultUnavailableError);
    const res = new SitePublisher(new StaticSiteGenerator(cliDb)).publishToLocalDirectory(
      path.join(tempRoot, 'out')
    );
    expect(res.success).toBe(false);
    expect(res.message).toContain('Open Webring Studio to publish');
    cliDb.close();
  });
});

describe('Loopback MCP HTTP Settings', () => {
  it('keeps the same port and access token across restarts', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-mcp-http-'));
    const manager = new PersonaManager(tempRoot);
    const settingsPath = path.join(tempRoot, 'mcp-http.json');
    try {
      const first = new McpHttpServer(new WebringMcpServer(manager, tempRoot), { settingsPath });
      const firstStatus = await first.start(0);
      await first.stop();

      const second = new McpHttpServer(new WebringMcpServer(manager, tempRoot), { settingsPath });
      const secondStatus = await second.start(0);
      await second.stop();

      expect(secondStatus.port).toBe(firstStatus.port);
      expect(secondStatus.accessToken).toBe(firstStatus.accessToken);
      // Windows has no POSIX permission bits (Node reports 666 for any writable file)
      if (process.platform !== 'win32') {
        expect((fs.statSync(settingsPath).mode & 0o777).toString(8)).toBe('600');
      }
    } finally {
      manager.closeAll();
      removeTempDir(tempRoot);
    }
  });
});

describe('SSRF Guard for Peer Crawling', () => {
  let server: http.Server;
  let port: number;

  beforeEach(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ secret: 'internal-only' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });

  afterEach(async () => {
    delete process.env.WEBRING_ALLOW_PRIVATE_PEERS;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('classifies private, local and metadata addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPrivateNetworkAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '172.32.0.1']) {
      expect(isPrivateNetworkAddress(ip), ip).toBe(false);
    }
  });

  it('refuses to fetch loopback addresses by IP or hostname', async () => {
    // Plain http:// is refused first, outside dev mode
    await expect(defaultJsonFetcher(`http://127.0.0.1:${port}/api/manifest.json`)).rejects.toThrow(
      /Refusing insecure http:\/\//
    );
    // https:// reaches the private-address guard, which refuses before connecting
    await expect(defaultJsonFetcher(`https://127.0.0.1:${port}/api/manifest.json`)).rejects.toThrow(
      /private or local network address/
    );
    await expect(defaultJsonFetcher(`https://localhost:${port}/api/manifest.json`)).rejects.toThrow(
      /private or local network address/
    );
    await expect(defaultJsonFetcher(`https://[::1]:${port}/x`)).rejects.toThrow(
      /private or local network address/
    );
  });

  it('reports a blocked peer as a failed crawl, and allows it when explicitly enabled', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-ssrf-'));
    const db = new StudioDatabase(dir, 'ssrf.sqlite');
    try {
      const res = await new RingCrawler(db).crawlFriendSite(`https://127.0.0.1:${port}`);
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/private or local network address/);

      process.env.WEBRING_ALLOW_PRIVATE_PEERS = '1';
      await expect(defaultJsonFetcher(`http://127.0.0.1:${port}/x`)).resolves.toEqual({
        secret: 'internal-only',
      });
    } finally {
      db.close();
      removeTempDir(dir);
    }
  });
});

describe('Curated Webrings (hosted rings, signed requests, sync)', () => {
  let tempRoot: string;
  const sites = new Map<string, { db: StudioDatabase; outDir: string }>();

  // Serves https://<name>.ring.test/... from each site's published folder
  const fetcher = async (url: string): Promise<unknown> => {
    const parsed = new URL(url);
    const site = sites.get(parsed.origin);
    if (!site) throw new Error(`HTTP 404 fetching ${url}`);
    const file = path.join(site.outDir, decodeURIComponent(parsed.pathname));
    if (!fs.existsSync(file)) throw new Error(`HTTP 404 fetching ${url}`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };

  const makeSite = (name: string) => {
    const siteUrl = `https://${name}.ring.test`;
    const dir = path.join(tempRoot, name);
    const db = new StudioDatabase(dir, `${name}.sqlite`);
    db.updateProfile({ siteUrl, handle: `${name}.ring.test`, displayName: name });
    const outDir = path.join(dir, 'public_html');
    sites.set(siteUrl, { db, outDir });
    return {
      db,
      siteUrl,
      outDir,
      rings: new RingService(db, fetcher),
      publish: () => new StaticSiteGenerator(db).generateToDirectory(outDir),
    };
  };

  const tick = () => new Promise((r) => setTimeout(r, 5));

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-rings-'));
    sites.clear();
  });

  afterEach(() => {
    for (const { db } of sites.values()) db.close();
    removeTempDir(tempRoot);
  });

  it('joins a ring end to end: signed request, approval, membership on both sides', async () => {
    const maya = makeSite('maya');
    const bob = makeSite('bob');
    const carol = makeSite('carol');
    const ring = maya.db.createHostedRing({ name: 'Photo Ring', description: 'Film photographers' });
    maya.publish();
    bob.publish();
    carol.publish();

    const { ring: bobRing, requestLink } = await bob.rings.requestToJoin(ring.hubUrl);
    expect(bobRing.status).toBe('requested');
    expect(requestLink).toMatch(/^webring:\/\/ring-request\?token=/);
    // Requests are private: nothing about the request is published
    bob.publish();
    expect(bob.db.buildSignedSiteBundle().connections.webrings).toHaveLength(0);

    const review = await maya.rings.reviewRequest(requestLink);
    expect(review.state).toBe('new');
    expect(review.applicant.siteUrl).toBe(bob.siteUrl);
    await maya.rings.decideRequest(requestLink, 'approve');
    const { requestLink: carolLink } = await carol.rings.requestToJoin(ring.hubUrl);
    await maya.rings.decideRequest(carolLink, 'approve');
    await tick();
    maya.publish();

    const [bobSync] = await bob.rings.syncJoinedRings();
    expect(bobSync.outcome).toBe('member');
    const joined = bob.db.getJoinedRings()[0];
    expect(joined.status).toBe('member');
    expect(joined.memberCount).toBe(3);
    // Order is maya, bob, carol
    expect(joined.prevSiteUrl).toBe(maya.siteUrl);
    expect(joined.nextSiteUrl).toBe(carol.siteUrl);
    // Random's members are saved so it works without the hub; never the site itself
    expect(joined.rotationUrls).toEqual([maya.siteUrl, carol.siteUrl]);
    expect(maya.db.getWebrings()[0].rotationUrls).toEqual([bob.siteUrl, carol.siteUrl]);
    bob.publish();
    const published = bob.db.buildSignedSiteBundle().connections.webrings[0];
    expect(published.hubUrl).toBe(ring.hubUrl);
    expect(published.rotationUrls).toEqual([maya.siteUrl, carol.siteUrl]);

    const [hostedSync] = await maya.rings.syncHostedRings();
    expect(hostedSync.confirmed).toEqual([bob.siteUrl]);
    expect(hostedSync.autoRemoved).toEqual([]);
    // Carol hasn't published the ring yet but is inside the grace period
    expect(maya.db.getHostedRing(ring.id).members.map((m) => m.siteUrl)).toContain(carol.siteUrl);
  });

  it('removes a confirmed member who leaves, and propagates removal and bans to the member', async () => {
    const maya = makeSite('maya');
    const bob = makeSite('bob');
    const ring = maya.db.createHostedRing({ name: 'Ring' });
    maya.publish();
    bob.publish();
    const { requestLink } = await bob.rings.requestToJoin(ring.hubUrl);
    await maya.rings.decideRequest(requestLink, 'approve');
    await tick();
    maya.publish();
    await bob.rings.syncJoinedRings();
    bob.publish();
    await maya.rings.syncHostedRings();

    // Bob leaves; Maya's sync removes him because he had confirmed before
    bob.db.deleteWebring(bob.db.getJoinedRings()[0].id);
    bob.publish();
    const [afterLeave] = await maya.rings.syncHostedRings();
    expect(afterLeave.autoRemoved).toEqual([bob.siteUrl]);

    // Bob re-joins, then Maya bans him
    const again = await bob.rings.requestToJoin(ring.hubUrl);
    await maya.rings.decideRequest(again.requestLink, 'approve');
    await tick();
    maya.publish();
    await bob.rings.syncJoinedRings();
    expect(bob.db.getJoinedRings()[0].status).toBe('member');
    await maya.rings.decideRequest(again.requestLink, 'ban', 'spam');
    await tick();
    maya.publish();
    const [removed] = await bob.rings.syncJoinedRings();
    expect(removed.outcome).toBe('removed');
    expect(bob.db.buildSignedSiteBundle().connections.webrings).toHaveLength(0);

    // A fresh request from a banned site is recognised and can't be approved
    const third = await bob.rings.requestToJoin(ring.hubUrl);
    expect((await maya.rings.reviewRequest(third.requestLink)).state).toBe('banned');
    await expect(maya.rings.decideRequest(third.requestLink, 'approve')).rejects.toThrow(/banned/);
  });

  it('ignores stale hub copies, and never removes anyone on a changed key or unsigned hub', async () => {
    const maya = makeSite('maya');
    const bob = makeSite('bob');
    const ring = maya.db.createHostedRing({ name: 'Ring' });
    maya.publish();
    bob.publish();
    const hubFile = path.join(maya.outDir, ring.hubPath);
    const beforeBob = fs.readFileSync(hubFile, 'utf8');
    const { requestLink } = await bob.rings.requestToJoin(ring.hubUrl);
    await maya.rings.decideRequest(requestLink, 'approve');
    await tick();
    maya.publish();
    await bob.rings.syncJoinedRings();
    expect(bob.db.getJoinedRings()[0].status).toBe('member');

    // An older (signed, valid) copy that doesn't list Bob is ignored
    const current = fs.readFileSync(hubFile, 'utf8');
    fs.writeFileSync(hubFile, beforeBob);
    expect((await bob.rings.syncJoinedRings())[0].outcome).toBe('unchanged');
    expect(bob.db.getJoinedRings()[0].status).toBe('member');

    // An unsigned hub that drops Bob can't remove him
    const unsigned = JSON.parse(current);
    delete unsigned.proof;
    unsigned.members = unsigned.members.filter((m: { siteUrl: string }) => m.siteUrl !== bob.siteUrl);
    unsigned.updatedAt = new Date(Date.now() + 60000).toISOString();
    fs.writeFileSync(hubFile, JSON.stringify(unsigned));
    expect((await bob.rings.syncJoinedRings())[0].outcome).toBe('unchanged');
    expect(bob.db.getJoinedRings()[0].status).toBe('member');

    // A changed maintainer key freezes the ring instead of removing anyone
    fs.writeFileSync(hubFile, current);
    const didFile = path.join(maya.outDir, '.well-known/did.json');
    const didDoc = JSON.parse(fs.readFileSync(didFile, 'utf8'));
    didDoc.verificationMethod[0].publicKeyPem = generateIdentityKeyPair().publicKeyPem;
    fs.writeFileSync(didFile, JSON.stringify(didDoc));
    const [frozen] = await bob.rings.syncJoinedRings();
    expect(frozen.outcome).toBe('unchanged');
    expect(frozen.warning).toMatch(/key changed/);
    expect(bob.db.getJoinedRings()[0].status).toBe('member');
  });

  it('refuses re-hosted hubs and non-https hub URLs, and propagates a closed ring', async () => {
    const maya = makeSite('maya');
    const mallory = makeSite('mallory');
    const bob = makeSite('bob');
    const ring = maya.db.createHostedRing({ name: 'Ring' });
    maya.publish();
    mallory.publish();
    bob.publish();

    // Mallory re-hosts Maya's signed hub on her own site
    const copyPath = path.join(mallory.outDir, 'api/rings/copied.json');
    fs.mkdirSync(path.dirname(copyPath), { recursive: true });
    fs.copyFileSync(path.join(maya.outDir, ring.hubPath), copyPath);
    await expect(bob.rings.requestToJoin(`${mallory.siteUrl}/api/rings/copied.json`)).rejects.toThrow(
      /lives at/
    );
    await expect(bob.rings.requestToJoin(`file://${path.join(maya.outDir, ring.hubPath)}`)).rejects.toThrow(
      /https/
    );
    await expect(bob.rings.requestToJoin(ring.hubUrl.replace('https:', 'http:'))).rejects.toThrow(/https/);

    const { requestLink } = await bob.rings.requestToJoin(ring.hubUrl);
    await maya.rings.decideRequest(requestLink, 'approve');
    await tick();
    maya.publish();
    await bob.rings.syncJoinedRings();
    maya.db.updateHostedRing(ring.id, { status: 'closed' });
    await tick();
    maya.publish();
    expect((await bob.rings.syncJoinedRings())[0].outcome).toBe('closed');
    expect(bob.db.getJoinedRings()[0].rotationUrls).toEqual([]);
    expect(bob.db.buildSignedSiteBundle().connections.webrings).toHaveLength(0);
    // The closed hub is still published, with no members
    const closedDoc = JSON.parse(fs.readFileSync(path.join(maya.outDir, ring.hubPath), 'utf8'));
    expect(closedDoc.status).toBe('closed');
    expect(closedDoc.members).toEqual([]);
  });

  it('rejects tampered, expired or misdirected requests', async () => {
    const maya = makeSite('maya');
    const bob = makeSite('bob');
    const other = makeSite('other');
    const ring = maya.db.createHostedRing({ name: 'Ring' });
    other.db.createHostedRing({ name: 'Other Ring' });
    maya.publish();
    bob.publish();
    other.publish();
    const { requestLink } = await bob.rings.requestToJoin(ring.hubUrl);

    const token = requestLink.split('token=')[1];
    const decoded = JSON.parse(Buffer.from(decodeURIComponent(token), 'base64url').toString('utf8'));
    decoded.displayName = 'Impostor';
    const tampered = Buffer.from(JSON.stringify(decoded)).toString('base64url');
    await expect(maya.rings.reviewRequest(tampered)).rejects.toThrow(/signature/);

    await expect(other.rings.reviewRequest(requestLink)).rejects.toThrow(/doesn’t host/);
    await expect(maya.rings.reviewRequest('webring://ring-request?token=garbage')).rejects.toThrow(/damaged/);
  });

  it('sends Random to a saved ring member, never the hub JSON, on the page and in the preview', async () => {
    const maya = makeSite('maya');
    const bob = makeSite('bob');
    const carol = makeSite('carol');
    const ring = maya.db.createHostedRing({ name: 'Ring' });
    maya.publish();
    for (const peer of [bob, carol]) {
      peer.publish();
      const { requestLink } = await peer.rings.requestToJoin(ring.hubUrl);
      await maya.rings.decideRequest(requestLink, 'approve');
      await tick();
    }
    maya.publish();
    await bob.rings.syncJoinedRings();

    const randomLink = async (html: string) => {
      const page = await renderPage(html);
      const link = /<a href="([^"]*)" data-ring-nav="random"[^>]*>/.exec(page.html);
      const rotation = link ? /data-ring-random="([^"]*)"/.exec(link[0]) : null;
      return link ? { href: link[1], rotation: (rotation ? rotation[1] : '').split(' ').filter(Boolean) } : null;
    };
    const generator = new StaticSiteGenerator(bob.db);
    const bundle = bob.db.buildSignedSiteBundle();
    for (const html of [
      generator.buildStandaloneProfileHtml(bundle),
      generator.buildStandaloneProfileHtml(bundle, { preview: true }),
    ]) {
      const link = await randomLink(html);
      expect(link).not.toBeNull();
      expect([maya.siteUrl, carol.siteUrl]).toContain(link!.href);
      expect(link!.rotation.sort()).toEqual([carol.siteUrl, maya.siteUrl]);
    }

    // No saved members and no directory: no Random rather than a link to the hub's JSON
    const bareHtml = generator.buildStandaloneProfileHtml({
      ...bundle,
      connections: {
        ...bundle.connections,
        webrings: bundle.connections.webrings.map((r) => ({ ...r, rotationUrls: undefined, directoryUrl: undefined })),
      },
    });
    expect(await randomLink(bareHtml)).toBeNull();
  });

  it('hosts an older ring entry on your own site, with its page at the old address', async () => {
    const maya = makeSite('maya');
    const legacy = maya.db.upsertJoinedRing({
      hubUrl: `${maya.siteUrl}/webring`,
      name: 'Science, Technology & Society',
      description: 'STS sites',
      status: 'legacy',
    });
    const elsewhere = maya.db.upsertJoinedRing({ hubUrl: 'https://other.ring.test/webring', status: 'legacy' });

    const ring = maya.db.hostLegacyRing(legacy.id);
    expect(ring.name).toBe('Science, Technology & Society');
    expect(ring.directoryPath).toBe('webring/index.html');
    expect(ring.directoryUrl).toBe(`${maya.siteUrl}/webring/`);
    expect(maya.db.getJoinedRings().map((r) => r.id)).toEqual([elsewhere.id]);
    // Someone else's site can't be hosted here
    expect(() => maya.db.hostLegacyRing(elsewhere.id)).toThrow(/isn't on your site/);

    maya.publish();
    const page = fs.readFileSync(path.join(maya.outDir, 'webring/index.html'), 'utf8');
    expect(page).toContain('Science, Technology &amp; Society');
    expect(JSON.parse(fs.readFileSync(path.join(maya.outDir, 'webring/ring.json'), 'utf8')).hubUrl).toBe(ring.hubUrl);
  });

  it('only accepts ring page addresses that are free and outside generated folders', () => {
    expect(normalizeRingPagePath('/webring')).toBe('webring/index.html');
    expect(normalizeRingPagePath('rings/Photo-Ring/index.html')).toBe('rings/photo-ring/index.html');
    for (const bad of ['', '/', '/api/rings', '/media/x', '/albums/trip', '/../etc', '/we ring', '/index.html']) {
      expect(() => normalizeRingPagePath(bad)).toThrow();
    }
    const maya = makeSite('maya');
    const first = maya.db.createHostedRing({ name: 'One', directoryPath: '/webring' });
    const second = maya.db.createHostedRing({ name: 'Two' });
    expect(second.directoryPath).toBe('rings/two/index.html');
    expect(() => maya.db.updateHostedRing(second.id, { directoryPath: '/webring' })).toThrow(/already uses/);
    expect(maya.db.updateHostedRing(first.id, { directoryPath: '/sts' }).directoryUrl).toBe(`${maya.siteUrl}/sts/`);
    expect(() => maya.db.updateHostedRing(first.id, { accent: 'red' })).toThrow(/hex/);
    expect(() => maya.db.updateHostedRing(first.id, { bannerUrl: 'javascript:alert(1)' })).toThrow(/banner/);
  });

  it('joins from a ring page link and publishes the ring page design with verified member cards', async () => {
    const maya = makeSite('maya');
    const bob = makeSite('bob');
    maya.db.updateProfile({ tagline: 'Maintainer' });
    bob.db.updateProfile({ tagline: 'Bob makes films', avatarUrl: 'media/profile/bob.jpg' });
    const created = maya.db.createHostedRing({ name: 'Film Ring', directoryPath: '/film' });
    const ring = maya.db.updateHostedRing(created.id, {
      tagline: 'Sites about film',
      rules: '**Be kind**',
      bannerUrl: 'https://maya.ring.test/media/banner.jpg',
      accent: '#ff3366',
    });
    maya.publish();
    bob.publish();

    // Joining with the page's address finds the hub through ring.json
    await expect(bob.rings.requestToJoin('https://nowhere.ring.test/film')).rejects.toThrow(/ring page/);
    const { requestLink, ring: joined } = await bob.rings.requestToJoin(ring.directoryUrl);
    expect(joined.hubUrl).toBe(ring.hubUrl);
    await maya.rings.decideRequest(requestLink, 'approve');
    await tick();
    maya.publish();
    await bob.rings.syncJoinedRings();
    bob.publish();

    // Before a verified check there's no member avatar; afterwards it comes from Bob's signed profile
    const hubBefore = maya.db.buildSignedHubDocuments()[0].doc;
    expect(hubBefore.members.find((m) => m.siteUrl === bob.siteUrl)!.avatarUrl).toBeUndefined();
    await maya.rings.syncHostedRings();
    const { doc } = maya.db.buildSignedHubDocuments()[0];
    expect(doc).toMatchObject({ tagline: 'Sites about film', rules: '**Be kind**', accent: '#ff3366' });
    expect(doc.bannerUrl).toBe('https://maya.ring.test/media/banner.jpg');
    expect(doc.members.find((m) => m.siteUrl === bob.siteUrl)).toMatchObject({
      avatarUrl: `${bob.siteUrl}/media/profile/bob.jpg`,
      tagline: 'Bob makes films',
    });
    expect(doc.members.find((m) => m.siteUrl === maya.siteUrl)!.tagline).toBe('Maintainer');

    maya.publish();
    const page = fs.readFileSync(path.join(maya.outDir, 'film/index.html'), 'utf8');
    expect(page).not.toMatch(/<script/i);
    expect(page).toContain('<strong>Be kind</strong>');
    expect(page).toContain('--accent: #ff3366');
    expect(page).toContain(`<link rel="alternate" type="application/json" href="${ring.hubUrl}"`);
    expect(page).toContain(`src="${bob.siteUrl}/media/profile/bob.jpg"`);
  });

  it('escapes everything on a ring page and only shows https images', () => {
    const html = buildRingDirectoryHtml({
      schemaVersion: '1',
      name: '<b>Ring</b>',
      description: '"quoted"',
      hubUrl: 'https://maya.ring.test/api/rings/r.json',
      maintainerUrl: 'https://maya.ring.test',
      updatedAt: new Date().toISOString(),
      bannerUrl: 'http://insecure.test/banner.jpg',
      accent: 'red;}</style><script>',
      rules: '<img src=x onerror=alert(1)>',
      members: [
        {
          siteUrl: 'https://bob.ring.test',
          displayName: '<script>x</script>',
          joinedAt: new Date().toISOString(),
          avatarUrl: 'javascript:alert(1)',
          tagline: '<i>hi</i>',
        },
      ],
    });
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('<b>Ring</b>');
    expect(html).not.toContain('insecure.test');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('--accent: #6366f1');
  });

  it('shows the rings a site is in as a profile block', async () => {
    const maya = makeSite('maya');
    const ring = maya.db.createHostedRing({ name: 'Photo Ring', description: 'Film photographers', directoryPath: '/photo' });
    maya.db.updateProfile({ layout: [{ id: 'my-rings', type: 'rings', visible: true, options: {} }] });
    const page = await renderPage(new StaticSiteGenerator(maya.db).buildStandaloneProfileHtml(maya.db.buildSignedSiteBundle()));
    expect(page.html).toContain('Photo Ring');
    expect(page.html).toContain('Film photographers');
    expect(page.html).toContain(`href="${ring.directoryUrl}"`);
  });

  it('deletes a hosted ring only once members could have seen it closed', async () => {
    const maya = makeSite('maya');
    const ring = maya.db.createHostedRing({ name: 'Old Ring' });
    maya.db.addRingMember(ring.id, {
      siteUrl: 'https://bob.ring.test',
      displayName: 'Bob',
      did: 'did:web:bob.ring.test',
      keyFingerprint: 'fp-bob',
    });
    maya.db.banRingMember(ring.id, { siteUrl: 'https://mallory.ring.test', reason: 'spam' });
    // Generating files isn't going live; the publisher records that separately
    const publishLive = () => {
      maya.publish();
      new StaticSiteGenerator(maya.db).recordPublished(maya.db.buildSignedSiteBundle());
    };
    publishLive();

    expect(() => maya.db.deleteHostedRing(ring.id)).toThrow(/Close "Old Ring"/);

    // Closed but not yet published: members still see it active
    await tick();
    maya.db.updateHostedRing(ring.id, { status: 'closed' });
    expect(() => maya.db.deleteHostedRing(ring.id)).toThrow(/Publish once after closing/);

    // Any change after that publish needs another publish
    await tick();
    publishLive();
    await tick();
    maya.db.updateHostedRing(ring.id, { description: 'Edited after publishing' });
    expect(() => maya.db.deleteHostedRing(ring.id)).toThrow(/Publish once after closing/);

    await tick();
    publishLive();
    const published = JSON.parse(fs.readFileSync(path.join(maya.outDir, ring.hubPath), 'utf8'));
    expect(published.status).toBe('closed');
    maya.db.deleteHostedRing(ring.id);

    expect(maya.db.getHostedRings()).toHaveLength(0);
    expect(maya.db.buildSignedHubDocuments()).toHaveLength(0);
    expect(maya.db.getWebrings()).toHaveLength(0);
    expect(maya.db.buildSignedSiteBundle().connections.webrings).toHaveLength(0);
    const raw = new DatabaseSync(path.join(tempRoot, 'maya', 'maya.sqlite'));
    try {
      for (const table of ['ring_members', 'ring_bans']) {
        const { n } = raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ring_id = ?`).get(ring.id) as { n: number };
        expect(n).toBe(0);
      }
    } finally {
      raw.close();
    }
    expect(() => maya.db.deleteHostedRing(ring.id)).toThrow(/not found/);
  });

  it('publishes small rings sensibly and converts the old hub in place', async () => {
    const maya = makeSite('maya');
    maya.db.createHostedRing({ name: 'Solo' });
    const solo = maya.db.getWebrings()[0];
    expect(solo.memberCount).toBe(1);
    expect(solo.prevSiteUrl).toBeUndefined();
    expect(solo.nextSiteUrl).toBeUndefined();

    // Old install: hub setting on, one public friend
    const legacyDir = path.join(tempRoot, 'legacy');
    const legacy = new StudioDatabase(legacyDir, 'legacy.sqlite');
    legacy.updateProfile({ siteUrl: 'https://legacy.ring.test', publishSettings: { publishWebringHub: true } });
    legacy.addOrUpdateFriend({ siteUrl: 'https://pal.ring.test', displayName: 'Pal', visibility: 'public' });
    legacy.close();

    const reopened = new StudioDatabase(legacyDir, 'legacy.sqlite');
    try {
      const [hosted] = reopened.getHostedRings();
      expect(hosted.hubPath).toBe('api/webring-hub.json');
      expect(hosted.members.map((m) => m.siteUrl)).toContain('https://pal.ring.test');
      expect(reopened.getProfile().publishSettings.publishWebringHub).toBe(false);
      expect(reopened.getJoinedRings().every((r) => r.status === 'legacy')).toBe(true);
      const out = path.join(legacyDir, 'out');
      new StaticSiteGenerator(reopened).generateToDirectory(out);
      const hub = JSON.parse(fs.readFileSync(path.join(out, 'api/webring-hub.json'), 'utf8'));
      expect(hub.hubUrl).toBe('https://legacy.ring.test/api/webring-hub.json');
      expect(hub.proof).toBeDefined();
    } finally {
      reopened.close();
    }
  });
});

describe('Scheduled Sync & Publish', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-schedule-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  const local = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi, 0, 0);

  it('computes the next run for each preset, catching up once after a gap', () => {
    // Interval: one interval after the anchor
    expect(nextRunAt({ kind: 'interval', minutes: 60 }, local(2026, 3, 2, 10, 15))).toEqual(local(2026, 3, 2, 11, 15));
    // Daily: later today, or tomorrow once the time has passed
    expect(nextRunAt({ kind: 'daily', time: '09:30' }, local(2026, 3, 2, 8, 0))).toEqual(local(2026, 3, 2, 9, 30));
    expect(nextRunAt({ kind: 'daily', time: '09:30' }, local(2026, 3, 2, 9, 30))).toEqual(local(2026, 3, 3, 9, 30));
    // Weekly (2026-03-02 is a Monday): Friday this week; Monday at the same time moves a week on
    expect(nextRunAt({ kind: 'weekly', weekday: 5, time: '18:00' }, local(2026, 3, 2, 12, 0))).toEqual(
      local(2026, 3, 6, 18, 0)
    );
    expect(nextRunAt({ kind: 'weekly', weekday: 1, time: '12:00' }, local(2026, 3, 2, 12, 0))).toEqual(
      local(2026, 3, 9, 12, 0)
    );
    // Daily slots keep local wall-clock time across a month of days (incl. any DST change)
    const later = nextRunAt({ kind: 'daily', time: '07:00' }, local(2026, 3, 28, 23, 0));
    expect([later.getHours(), later.getMinutes()]).toEqual([7, 0]);
    // After a long gap the job is due once; running moves the anchor to "now"
    const job = { enabled: true, preset: { kind: 'daily' as const, time: '09:00' }, since: local(2026, 3, 1, 8, 0).toISOString() };
    expect(jobNextRunAt(job) <= local(2026, 3, 20, 12, 0)).toBe(true);
    const afterRun = { ...job, lastRunAt: local(2026, 3, 20, 12, 0).toISOString() };
    expect(jobNextRunAt(afterRun)).toEqual(local(2026, 3, 21, 9, 0));
  });

  it('queues due jobs in order, one at a time, and respects pause and disabled schedules', async () => {
    let now = local(2026, 3, 2, 8, 0);
    const calls: string[] = [];
    let concurrent = 0;
    let maxConcurrent = 0;
    const slow = async (label: string) => {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      calls.push(label);
      await new Promise((r) => setTimeout(r, 5));
      concurrent--;
      return { at: now.toISOString(), status: 'ok' as const, message: label };
    };
    const scheduler = new Scheduler({
      configPath: path.join(tempRoot, 'scheduler.json'),
      listPersonaIds: () => ['a', 'b'],
      now: () => now,
      runner: {
        sync: (id) => slow(`sync:${id}`),
        publish: (id, destination) => slow(`publish:${id}:${destination}`),
      },
    });
    scheduler.setPersonaSchedule('a', {
      sync: { enabled: true, preset: { kind: 'interval', minutes: 15 } },
      publish: { enabled: true, preset: { kind: 'interval', minutes: 60 }, destination: 'github' },
    });
    scheduler.setPersonaSchedule('b', { sync: { enabled: true, preset: { kind: 'interval', minutes: 60 } } });

    await scheduler.tick();
    expect(calls).toEqual([]);

    now = local(2026, 3, 2, 9, 5);
    await scheduler.tick();
    expect(calls).toEqual(['sync:a', 'publish:a:github', 'sync:b']);
    expect(maxConcurrent).toBe(1);
    const config = scheduler.loadConfig();
    expect(config.personas.a.sync.lastResult?.message).toBe('sync:a');
    expect(config.history).toHaveLength(3);

    // Ran at 09:05, so nothing is due a minute later; paused stops everything
    now = local(2026, 3, 2, 9, 6);
    await scheduler.tick();
    expect(calls).toHaveLength(3);
    scheduler.setAppSettings({ paused: true });
    now = local(2026, 3, 2, 12, 0);
    await scheduler.tick();
    expect(calls).toHaveLength(3);

    // Edits written by another process (e.g. the MCP CLI) are picked up on the next tick
    const raw = JSON.parse(fs.readFileSync(path.join(tempRoot, 'scheduler.json'), 'utf8'));
    raw.paused = false;
    raw.personas.b.sync.enabled = false;
    fs.writeFileSync(path.join(tempRoot, 'scheduler.json'), JSON.stringify(raw));
    await scheduler.tick();
    expect(calls.slice(3)).toEqual(['sync:a', 'publish:a:github']);

    // Schedules for deleted personas are dropped
    const pruned = new Scheduler({
      configPath: path.join(tempRoot, 'scheduler.json'),
      listPersonaIds: () => ['a'],
      runner: { sync: () => slow('x'), publish: () => slow('y') },
    });
    expect(Object.keys(pruned.loadConfig().personas)).toEqual(['a']);
  });

  it('records a failed job as a run so it waits for its next slot, and serialises with manual work', async () => {
    let now = local(2026, 3, 2, 10, 0);
    const scheduler = new Scheduler({
      configPath: path.join(tempRoot, 'scheduler.json'),
      listPersonaIds: () => ['a'],
      now: () => now,
      runner: {
        sync: () => Promise.reject(new Error('host unreachable')),
        publish: () => Promise.reject(new Error('unused')),
      },
    });
    scheduler.setPersonaSchedule('a', { sync: { enabled: true, preset: { kind: 'interval', minutes: 15 } } });
    now = local(2026, 3, 2, 10, 20);
    await scheduler.tick();
    const first = scheduler.loadConfig().personas.a.sync;
    expect(first.lastResult?.status).toBe('failed');
    expect(first.lastResult?.message).toBe('host unreachable');
    now = local(2026, 3, 2, 10, 21);
    await scheduler.tick();
    expect(scheduler.loadConfig().history).toHaveLength(1);

    const order: string[] = [];
    const manual = scheduler.runExclusive('a', async () => {
      await new Promise((r) => setTimeout(r, 10));
      order.push('manual');
    });
    const second = scheduler.runExclusive('a', async () => {
      order.push('second');
    });
    await Promise.all([manual, second]);
    expect(order).toEqual(['manual', 'second']);
  });

  it('fingerprints site content, ignoring timestamps and signatures', async () => {
    const dir = path.join(tempRoot, 'fp');
    const mediaDir = path.join(dir, 'media');
    const db = new StudioDatabase(dir, 'fp.sqlite');
    try {
      db.updateProfile({ siteUrl: 'https://fp.ring.test' });
      const generator = new StaticSiteGenerator(db, mediaDir);
      const base = generator.contentFingerprint();
      await new Promise((r) => setTimeout(r, 5));
      expect(generator.contentFingerprint()).toBe(base);

      db.createItem({ type: 'post', title: 'New', commentary: '' });
      const afterPost = generator.contentFingerprint();
      expect(afterPost).not.toBe(base);

      db.updateProfile({ publishSettings: { publishEndorsements: true } });
      db.upsertEndorsement({
        targetCanonicalUrl: 'https://fp.ring.test/api/items.json#item-x',
        authorSiteUrl: 'https://pal.ring.test',
        authorName: 'Pal',
        authorAvatarUrl: '',
        type: 'like',
        commentary: '',
        sourceItemUrl: 'https://pal.ring.test/api/items.json#item-1',
        createdAt: new Date().toISOString(),
        verifiedSignature: true,
      });
      const afterEndorsement = generator.contentFingerprint();
      expect(afterEndorsement).not.toBe(afterPost);

      const ring = db.createHostedRing({ name: 'FP Ring' });
      const afterRing = generator.contentFingerprint();
      expect(afterRing).not.toBe(afterEndorsement);
      db.addRingMember(ring.id, { siteUrl: 'https://pal.ring.test', displayName: 'Pal', did: '', keyFingerprint: '' });
      const afterMember = generator.contentFingerprint();
      expect(afterMember).not.toBe(afterRing);

      // Files no photo uses aren't published, so they don't count
      fs.mkdirSync(path.join(mediaDir, 'albums', 'a1'), { recursive: true });
      fs.writeFileSync(path.join(mediaDir, 'stray.jpg'), 'pixels');
      expect(generator.contentFingerprint()).toBe(afterMember);
      // A photo's file changing on disk does
      const album = db.createAlbum({ title: 'FP' });
      fs.writeFileSync(path.join(mediaDir, 'albums', 'a1', 'p.jpg'), 'pixels');
      db.addPhotoToAlbum({ albumId: album.id, url: 'media/albums/a1/p.jpg' });
      const withPhoto = generator.contentFingerprint();
      expect(withPhoto).not.toBe(afterMember);
      fs.writeFileSync(path.join(mediaDir, 'albums', 'a1', 'p.jpg'), 'different pixels');
      expect(generator.contentFingerprint()).not.toBe(withPhoto);
    } finally {
      db.close();
    }
  });

  it('runs a scheduled publish for a non-active persona with its own key, skipping when unchanged', async () => {
    const manager = new PersonaManager(path.join(tempRoot, 'studio'));
    try {
      const created = manager.createPersona({
        label: 'Second',
        displayName: 'Second Self',
        siteUrl: 'https://second.ring.test',
      });
      const secondId = created.created.id;
      manager.switchPersona('default');
      const activeBefore = manager.getActiveContext().db.getProfile().siteUrl;
      const exportDir = path.join(tempRoot, 'second-export');
      const paths = { userDataDir: path.join(tempRoot, 'studio'), tempDir: tempRoot };

      const first = await manager.withPersonaContext(secondId, async (ctx) => {
        ctx.db.updateProfile({ publishSettings: { exportPath: exportDir } });
        return runScheduledPublish(ctx, 'local', false, paths);
      });
      expect(first.status).toBe('ok');
      const didDoc = JSON.parse(fs.readFileSync(path.join(exportDir, '.well-known/did.json'), 'utf8'));
      expect(didDoc.id).toBe('did:web:second.ring.test');
      const profileDoc = JSON.parse(fs.readFileSync(path.join(exportDir, 'api/profile.json'), 'utf8'));
      expect(verifyDocumentSignature(profileDoc, didDoc.verificationMethod[0].publicKeyPem)).toBe(true);

      const second = await manager.withPersonaContext(secondId, (ctx) =>
        runScheduledPublish(ctx, 'local', false, paths)
      );
      expect(second.status).toBe('skipped');

      // The active persona is untouched and still usable
      expect(manager.getActivePersonaId()).toBe('default');
      expect(manager.getActiveContext().db.getProfile().siteUrl).toBe(activeBefore);

      // A destination that isn't set up fails without publishing anything
      const remote = await manager.withPersonaContext(secondId, async (ctx) => {
        ctx.db.createItem({ type: 'post', title: 'Changed', commentary: '' });
        return runScheduledPublish(ctx, 'remote', false, paths);
      });
      expect(remote.status).toBe('failed');
      expect(remote.message).toMatch(/host and username/);
    } finally {
      manager.closeAll();
    }
  });
});

describe('Auto-publish after changes', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-autopublish-'));
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    removeTempDir(tempRoot);
  });

  const ok = (message: string): JobResult => ({ at: new Date().toISOString(), status: 'ok', message });

  /** A scheduler plus an AutoPublisher whose publish is recorded (and can be held open). */
  const setup = (options: { unpublished?: () => boolean } = {}) => {
    const scheduler = new Scheduler({
      configPath: path.join(tempRoot, 'scheduler.json'),
      listPersonaIds: () => ['a', 'b'],
      runner: {
        sync: () => Promise.reject(new Error('unused')),
        publish: () => Promise.reject(new Error('unused')),
      },
    });
    const publishes: Array<{ personaId: string; destination: string }> = [];
    let hold: Promise<void> | null = null;
    const finished: JobResult[] = [];
    const autoPublisher = new AutoPublisher({
      scheduler,
      listPersonaIds: () => ['a', 'b'],
      hasUnpublishedChanges: async () => (options.unpublished ? options.unpublished() : false),
      publish: async (personaId, destination) => {
        publishes.push({ personaId, destination });
        if (hold) await hold;
        return ok(`published ${personaId}`);
      },
      onFinished: (_id, result) => finished.push(result),
    });
    return {
      scheduler,
      autoPublisher,
      publishes,
      finished,
      holdPublishes: () => {
        let release!: () => void;
        hold = new Promise<void>((r) => (release = r));
        return () => {
          hold = null;
          release();
        };
      },
    };
  };

  it('does nothing while turned off or paused', async () => {
    const { scheduler, autoPublisher, publishes } = setup();
    expect(autoPublisher.noteLocalChange('a', 'post')).toBeNull();
    scheduler.setPersonaSchedule('a', { autoPublish: { enabled: true, delaySeconds: 30 } });
    scheduler.setAppSettings({ paused: true });
    expect(autoPublisher.noteLocalChange('a', 'post')).toBeNull();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(publishes).toEqual([]);
    expect(autoPublisher.status('a').state).toBe('idle');
  });

  it('batches changes within the delay into one publish to the publish destination, without resetting the timer', async () => {
    const { scheduler, autoPublisher, publishes, finished } = setup();
    scheduler.setPersonaSchedule('a', {
      publish: { destination: 'github' },
      autoPublish: { enabled: true, delaySeconds: 30 },
    });

    const pending = autoPublisher.noteLocalChange('a', 'post');
    expect(pending?.state).toBe('pending');
    await vi.advanceTimersByTimeAsync(20 * 1000);
    autoPublisher.noteLocalChange('a', 'like');
    autoPublisher.noteLocalChange('a', 'friend');
    expect(autoPublisher.status('a').reasons.sort()).toEqual(['friend', 'like', 'post']);

    // Due 30 s after the first change, not 30 s after the last one
    await vi.advanceTimersByTimeAsync(9 * 1000);
    expect(publishes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(publishes).toEqual([{ personaId: 'a', destination: 'github' }]);
    expect(finished.map((r) => r.message)).toEqual(['Auto-publish: published a']);
    expect(autoPublisher.status('a')).toMatchObject({ state: 'idle', reasons: [] });

    // Recorded in the history without moving the scheduled publish's anchor
    const config = scheduler.loadConfig();
    expect(config.history[0]).toMatchObject({ personaId: 'a', job: 'publish', message: 'Auto-publish: published a' });
    expect(config.personas.a.publish.lastRunAt).toBeUndefined();

    // Other personas are untouched
    expect(autoPublisher.status('b').state).toBe('idle');
  });

  it('runs one follow-up publish for changes made while publishing', async () => {
    const { scheduler, autoPublisher, publishes, holdPublishes } = setup();
    scheduler.setPersonaSchedule('a', { autoPublish: { enabled: true, delaySeconds: 30 } });
    const release = holdPublishes();
    autoPublisher.noteLocalChange('a', 'post');
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(autoPublisher.status('a').state).toBe('running');

    autoPublisher.noteLocalChange('a', 'like');
    autoPublisher.noteLocalChange('a', 'share');
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(autoPublisher.status('a').state).toBe('pending');
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(publishes).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(publishes).toHaveLength(2);
  });

  it('waits for the persona lock, so it never overlaps a manual or scheduled run', async () => {
    const { scheduler, autoPublisher, publishes } = setup();
    scheduler.setPersonaSchedule('a', { autoPublish: { enabled: true, delaySeconds: 30 } });
    let releaseManual!: () => void;
    const manual = scheduler.runExclusive('a', () => new Promise<void>((r) => (releaseManual = r)));
    autoPublisher.noteLocalChange('a', 'post');
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(publishes).toEqual([]);
    releaseManual();
    await manual;
    await vi.advanceTimersByTimeAsync(0);
    expect(publishes).toHaveLength(1);
  });

  it('publish now, cancel, turning off, and picking up unpublished changes at start-up', async () => {
    let unpublished = true;
    const { scheduler, autoPublisher, publishes } = setup({ unpublished: () => unpublished });
    scheduler.setPersonaSchedule('a', { autoPublish: { enabled: true, delaySeconds: 3600 } });

    // Start-up: changes left from last time get a pending publish (only for personas with it on)
    await autoPublisher.refresh();
    expect(autoPublisher.status('a')).toMatchObject({ state: 'pending', reasons: ['unpublished changes'] });
    expect(autoPublisher.status('b').state).toBe('idle');

    // Publish now doesn't wait for the hour
    const result = await autoPublisher.publishNow('a');
    expect(result.status).toBe('ok');
    expect(publishes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(publishes).toHaveLength(1);

    // Cancel drops the pending publish
    autoPublisher.noteLocalChange('a', 'post');
    autoPublisher.cancel('a');
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(publishes).toHaveLength(1);

    // Turning it off cancels a pending one on refresh
    autoPublisher.noteLocalChange('a', 'post');
    scheduler.setPersonaSchedule('a', { autoPublish: { enabled: false } });
    await autoPublisher.refresh(['a']);
    expect(autoPublisher.status('a').state).toBe('idle');
    unpublished = false;
  });

  it('loads schedule files written before auto-publish existed, and rejects unknown delays', () => {
    const configPath = path.join(tempRoot, 'scheduler.json');
    const old = defaultSchedulerConfig();
    const { autoPublish: _dropped, ...legacy } = defaultPersonaSchedule();
    fs.writeFileSync(configPath, JSON.stringify({ ...old, personas: { a: legacy } }));
    const scheduler = new Scheduler({
      configPath,
      listPersonaIds: () => ['a'],
      runner: { sync: () => Promise.reject(new Error('unused')), publish: () => Promise.reject(new Error('unused')) },
    });
    expect(scheduler.getPersonaSchedule('a').autoPublish).toMatchObject({ enabled: false, delaySeconds: 120 });
    const updated = scheduler.setPersonaSchedule('a', {
      autoPublish: { enabled: true, delaySeconds: 5 as unknown as 30 },
    });
    expect(updated.autoPublish).toMatchObject({ enabled: true, delaySeconds: 120 });
    expect(updated.sync).toEqual(legacy.sync);
  });

  it('MCP: changes friends should see tell the app, and publish waits for the persona lock', async () => {
    vi.useRealTimers();
    const manager = new PersonaManager(path.join(tempRoot, 'studio'));
    try {
      const ctx = manager.getActiveContext();
      const exportDir = path.join(tempRoot, 'export');
      ctx.db.updateProfile({ publishSettings: { ...ctx.db.getProfile().publishSettings, exportPath: exportDir } });
      const scheduler = new Scheduler({
        configPath: path.join(tempRoot, 'scheduler.json'),
        listPersonaIds: () => manager.listPersonaRecords().map((p) => p.id),
        runner: { sync: () => Promise.reject(new Error('unused')), publish: () => Promise.reject(new Error('unused')) },
      });
      const mcp = new WebringMcpServer(manager, tempRoot);
      mcp.attachScheduler(scheduler);
      const changes: string[] = [];
      mcp.attachAppServices({
        publishPaths: () => ({ userDataDir: tempRoot, tempDir: tempRoot }),
        deviceLogin: {} as GitHubDeviceLogin,
        onLocalChange: (personaId, reason) => changes.push(`${personaId}:${reason}`),
      });

      // A change counts when it alters what the site would publish (phase 7): a post does; a read
      // and a private friend (never published) don't
      await mcp.executeToolCall('webring_create_post', { commentary: 'Hello ring' });
      await mcp.executeToolCall('webring_list_items', {});
      await mcp.executeToolCall('webring_add_friend', { siteUrl: 'https://friend.ring.test', displayName: 'Friend' });
      expect(changes).toEqual([`${ctx.persona.id}:Published Wall Post "Hello ring"`]);

      // Settings through MCP
      const set = await mcp.executeToolCall('webring_set_schedule', { autoPublishEnabled: true, autoPublishDelaySeconds: 600 });
      expect((set.data as { schedule: { autoPublish: unknown } }).schedule.autoPublish).toMatchObject({
        enabled: true,
        delaySeconds: 600,
      });
      expect((await mcp.executeToolCall('webring_set_schedule', { autoPublishDelaySeconds: 5 })).isError).toBe(true);

      // An MCP publish queues behind work already holding the lock
      const order: string[] = [];
      let releaseManual!: () => void;
      const manual = scheduler.runExclusive(ctx.persona.id, async () => {
        await new Promise<void>((r) => (releaseManual = r));
        order.push('manual');
      });
      const publish = mcp.executeToolCall('webring_publish', { destination: 'local' }).then((r) => {
        order.push('publish');
        return r;
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(order).toEqual([]);
      releaseManual();
      await manual;
      expect((await publish).isError).toBeUndefined();
      expect(order).toEqual(['manual', 'publish']);
    } finally {
      manager.closeAll();
    }
  });
});

describe('Release defaults (no sample content)', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-defaults-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  it('starts new installs empty, with a placeholder profile', () => {
    const db = new StudioDatabase(tempRoot, 'fresh.sqlite');
    try {
      const profile = db.getProfile();
      expect(isPlaceholderSiteUrl(profile.siteUrl)).toBe(true);
      expect(profile.displayName).toBe('Your Name');
      expect(profile.bio).toBe('');
      expect(db.getItems()).toHaveLength(0);
      expect(db.getAlbums()).toHaveLength(0);
      expect(db.getFriends()).toHaveLength(0);
      expect(db.getJoinedRings()).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('removes untouched sample content from older installs and keeps anything edited', () => {
    const dbFile = path.join(tempRoot, 'old.sqlite');
    new StudioDatabase(tempRoot, 'old.sqlite').close();

    // Recreate what older versions seeded, as an old install would have it
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite');
    const raw = new DatabaseSync(dbFile);
    const now = new Date().toISOString();
    raw.prepare(
      `UPDATE profile SET site_url = ?, handle = ?, display_name = ?, tagline = ?, bio = ?, location = ?,
         avatar_url = ?, banner_url = ?, interests_json = ?, atproto_handle = ?, publish_settings_json = '{}'`
    ).run(
      LEGACY_DEMO_PROFILE.siteUrl,
      LEGACY_DEMO_PROFILE.handle,
      LEGACY_DEMO_PROFILE.displayName,
      'My own tagline', // the user changed this one
      LEGACY_DEMO_PROFILE.bio,
      LEGACY_DEMO_PROFILE.location,
      LEGACY_DEMO_PROFILE.avatarUrl,
      LEGACY_DEMO_PROFILE.bannerUrl,
      JSON.stringify(LEGACY_DEMO_PROFILE.interests),
      LEGACY_DEMO_PROFILE.atprotoHandle
    );
    raw.prepare(
      `INSERT INTO albums (id, title, description, cover_url, tags_json, created_at, updated_at)
       VALUES ('album-pnw-trails', 'Misty Morning Trails', '', '', '[]', ?, ?)`
    ).run(now, now);
    raw.prepare(
      `INSERT INTO photos (id, album_id, url, thumb_url, caption, alt_text, tags_json, created_at)
       VALUES ('photo-sunbeams', 'album-pnw-trails', ?, '', '', '', '[]', ?)`
    ).run(LEGACY_DEMO_PHOTOS[0].url, now);
    const insertItem = raw.prepare(
      `INSERT INTO items (id, type, title, target_url, category, commentary, tags_json, created_at)
       VALUES (?, 'post', ?, '', 'status', '', '[]', ?)`
    );
    insertItem.run('item-welcome-post', 'Building My Own Static Social Wall on the IndieWeb', now);
    insertItem.run('item-camera-rec', 'My edited review of the OM-1', now); // edited: keep
    insertItem.run('item-user-post', 'A post the user wrote', now); // not seeded: keep
    raw.prepare(
      `INSERT INTO friends (id, site_url, did, display_name, handle, relationship_json, visibility, added_at)
       VALUES ('friend-maya', 'https://maya.indiering.social', 'did:web:maya.indiering.social', 'Maya Lin', 'maya', '[]', 'private', ?)`
    ).run(now);
    raw.prepare(
      `INSERT INTO network_feed (id, friend_site_url, friend_name, entry_type, title, canonical_url, target_url, created_at)
       VALUES ('feed-demo', 'https://maya.indiering.social', 'Maya Lin', 'post', 'Demo', 'https://maya.indiering.social/api/items.json#x', '', ?)`
    ).run(now);
    raw.prepare(
      `INSERT INTO webrings (id, name, hub_url, description, prev_site_url, next_site_url, joined_at)
       VALUES ('ring-indie-craft', 'Indie Craft & Photo Ring', 'https://ring.indiecraft.org/webring-hub.json', '', '', '', ?)`
    ).run(now);
    raw.close();

    const db = new StudioDatabase(tempRoot, 'old.sqlite');
    try {
      const profile = db.getProfile();
      expect(isPlaceholderSiteUrl(profile.siteUrl)).toBe(true);
      expect(profile.displayName).toBe('Your Name');
      expect(profile.tagline).toBe('My own tagline');
      expect(profile.bio).toBe('');
      expect(profile.interests).toEqual([]);
      expect(db.getItems().map((i) => i.id).sort()).toEqual(['item-camera-rec', 'item-user-post']);
      expect(db.getAlbums()).toHaveLength(0);
      expect(db.getFriends()).toHaveLength(0);
      expect(db.getNetworkFeed()).toHaveLength(0);
      expect(db.getJoinedRings()).toHaveLength(0);
    } finally {
      db.close();
    }

    // Runs once: content added afterwards with the same ids is left alone
    const again = new DatabaseSync(dbFile);
    again.prepare(
      `INSERT INTO items (id, type, title, target_url, category, commentary, tags_json, created_at)
       VALUES ('item-welcome-post', 'post', 'Building My Own Static Social Wall on the IndieWeb', '', 'status', '', '[]', ?)`
    ).run(now);
    again.close();
    const reopened = new StudioDatabase(tempRoot, 'old.sqlite');
    try {
      expect(reopened.getItems().some((i) => i.id === 'item-welcome-post')).toBe(true);
    } finally {
      reopened.close();
    }
  });
});

describe('Media Library', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-media-'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    removeTempDir(tempRoot);
  });

  /** A JPEG with an EXIF block (orientation + a fake GPS marker) like a phone photo. */
  const makePhoneJpeg = (width: number, height: number, orientation: number, seed = 0): Buffer => {
    const data = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      data[i * 4] = (i + seed) % 256;
      data[i * 4 + 1] = (i * 3 + seed) % 256;
      data[i * 4 + 2] = 128;
      data[i * 4 + 3] = 255;
    }
    const encoded = jpegJs.encode({ data, width, height }, 90).data;
    const tiff = Buffer.alloc(26);
    tiff.write('II', 0, 'ascii');
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(1, 8); // one IFD entry
    tiff.writeUInt16LE(0x0112, 10); // Orientation
    tiff.writeUInt16LE(3, 12); // SHORT
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt16LE(orientation, 18);
    tiff.writeUInt32LE(0, 22);
    const payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff, Buffer.from('GPS-SECRET-48.8584N', 'ascii')]);
    const header = Buffer.from([0xff, 0xe1, 0, 0]);
    header.writeUInt16BE(payload.length + 2, 2);
    return Buffer.concat([encoded.subarray(0, 2), header, payload, encoded.subarray(2)]);
  };

  const makeSite = (name: string) => {
    const dir = path.join(tempRoot, name);
    const db = new StudioDatabase(dir, `${name}.sqlite`);
    db.updateProfile({ siteUrl: `https://${name}.example`, displayName: name });
    const mediaDir = path.join(dir, 'media-store');
    const library = new MediaLibrary(mediaDir);
    const generator = new StaticSiteGenerator(db, mediaDir);
    return { db, library, generator, publisher: new SitePublisher(generator), dir };
  };

  it('cleans up a post image that was replaced, removed or deleted with its post', async () => {
    const site = makeSite('posts');
    const image = async (name: string, seed: number) => {
      const file = path.join(tempRoot, name);
      fs.writeFileSync(file, makePhoneJpeg(600, 400, 1, seed));
      return (await site.library.importPhoto(file, 'wall-posts')).url;
    };
    const first = await image('one.jpg', 1);
    const post = site.db.createItem({ type: 'post', commentary: 'Look', mediaUrl: first });
    const second = await image('two.jpg', 2);
    site.db.updateItem(post.id, { mediaUrl: second });
    cleanUpLibrary(site.db, site.library);
    expect(fs.existsSync(site.library.resolveLocalUrl(first)!)).toBe(false);
    expect(fs.existsSync(site.library.resolveLocalUrl(second)!)).toBe(true);
    site.db.deleteItem(post.id);
    cleanUpLibrary(site.db, site.library);
    expect(fs.existsSync(site.library.resolveLocalUrl(second)!)).toBe(false);
    site.db.close();
  });

  it('keeps exactly one uploaded profile photo and banner, replacing the old file', async () => {
    const site = makeSite('prof');
    const write = (name: string, jpeg: Buffer) => {
      const file = path.join(tempRoot, name);
      fs.writeFileSync(file, jpeg);
      return file;
    };
    const firstAvatar = await setProfileImageFromFile(site.db, site.library, 'avatar', write('a1.jpg', makePhoneJpeg(1600, 1200, 6, 1)));
    expect(firstAvatar).toMatch(/^media\/profile\/avatar-[0-9a-f]{20}\.jpg$/);
    const firstFile = site.library.resolveLocalUrl(firstAvatar)!;
    const decoded = jpegJs.decode(fs.readFileSync(firstFile));
    expect([decoded.width, decoded.height]).toEqual([600, 800]); // upright (orientation 6), fits 800
    expect(fs.readFileSync(firstFile).includes(Buffer.from('GPS-SECRET'))).toBe(false);

    const banner = await setProfileImageFromFile(site.db, site.library, 'banner', write('b.jpg', makePhoneJpeg(3000, 1000, 1, 3)));
    const avatar = await setProfileImageFromFile(site.db, site.library, 'avatar', write('a2.jpg', makePhoneJpeg(1600, 1200, 1, 2)));
    expect(avatar).not.toBe(firstAvatar);
    expect(fs.existsSync(firstFile)).toBe(false); // the old upload is gone
    expect(site.db.getProfile()).toMatchObject({ avatarUrl: avatar, bannerUrl: banner });
    expect(fs.readdirSync(path.join(site.dir, 'media-store', 'profile'))).toHaveLength(2);

    const out = path.join(tempRoot, 'out');
    site.generator.generateToDirectory(out);
    expect(fs.existsSync(path.join(out, avatar))).toBe(true);
    expect(fs.existsSync(path.join(out, banner))).toBe(true);

    // Switching to an album photo removes the uploaded file; the photo stays while it's in use
    const album = site.db.createAlbum({ title: 'Me' });
    const report = await importPhotosIntoAlbum(site.db, site.library, album.id, [write('me.jpg', makePhoneJpeg(900, 900, 1, 4))]);
    const photo = site.db.getAlbums()[0].photos[0];
    site.db.updateProfile({ avatarUrl: photo.thumbUrl });
    cleanUpLibrary(site.db, site.library);
    expect(fs.existsSync(site.library.resolveLocalUrl(avatar)!)).toBe(false);
    deletePhotoWithFiles(site.db, site.library, report.added[0]);
    expect(fs.existsSync(site.library.resolveLocalUrl(photo.thumbUrl)!)).toBe(true);
    site.db.close();
  });

  it('publishes upright, resized, metadata-free copies and keeps the original locally', async () => {
    const source = path.join(tempRoot, 'phone.jpg');
    fs.writeFileSync(source, makePhoneJpeg(3000, 1000, 6));
    expect(readJpegOrientation(fs.readFileSync(source))).toBe(6);

    const library = new MediaLibrary(path.join(tempRoot, 'store'));
    const media = await library.importPhoto(source, 'album-1');
    // Orientation 6 = rotate 90°, so a 3000x1000 landscape becomes portrait, then fits 2048
    expect([media.width, media.height]).toEqual([683, 2048]);
    expect(Math.max(media.thumbWidth, media.thumbHeight)).toBe(480);
    const web = fs.readFileSync(library.resolveLocalUrl(media.url)!);
    expect(web.includes(Buffer.from('GPS-SECRET'))).toBe(false);
    expect(web.includes(Buffer.from('Exif'))).toBe(false);
    expect(sha256Hex(web)).toBe(media.sha256);
    expect(media.url).toBe(`media/albums/album-1/${media.sha256.slice(0, 20)}.jpg`);
    expect(fs.readFileSync(media.originalPath).equals(fs.readFileSync(source))).toBe(true);

    // PNG keeps transparency
    const png = new PNG({ width: 4, height: 4 });
    png.data.fill(0);
    const pngPath = path.join(tempRoot, 'logo.png');
    fs.writeFileSync(pngPath, PNG.sync.write(png));
    const pngMedia = await library.importPhoto(pngPath, 'album-1');
    expect(pngMedia.mimeType).toBe('image/png');
    expect(PNG.sync.read(fs.readFileSync(library.resolveLocalUrl(pngMedia.url)!)).data[3]).toBe(0);

    // Other formats are refused with a clear message, and paths can't escape the library
    const gif = path.join(tempRoot, 'anim.gif');
    fs.writeFileSync(gif, 'GIF89a....');
    await expect(library.importPhoto(gif, 'album-1')).rejects.toThrow(UnsupportedImageError);
    expect(library.resolveLocalUrl('media/../../etc/passwd')).toBeNull();
  });

  it('exports albums with signed manifests and reflects replaced and removed photos', async () => {
    const site = makeSite('alice');
    const album = site.db.createAlbum({ title: 'Trip' });
    const files = [0, 1].map((n) => {
      const f = path.join(tempRoot, `p${n}.jpg`);
      fs.writeFileSync(f, makePhoneJpeg(64, 48, 1, n * 50));
      return f;
    });
    const report = await importPhotosIntoAlbum(site.db, site.library, album.id, files);
    expect(report.added).toHaveLength(2);

    const out = path.join(tempRoot, 'export');
    fs.mkdirSync(path.join(out, 'media/albums/old'), { recursive: true });
    fs.writeFileSync(path.join(out, 'README.md'), 'mine'); // not Studio's: must survive
    fs.writeFileSync(path.join(out, 'media/albums/old/stale.jpg'), 'old'); // Studio's old photo area
    fs.writeFileSync(path.join(out, '.webring-studio-export'), 'webring-studio export\n'); // a folder Studio exported to before
    expect(site.publisher.publishToLocalDirectory(out).success).toBe(true);

    const manifestPath = path.join(out, `media/albums/${album.id}/manifest.json`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const didDoc = JSON.parse(fs.readFileSync(path.join(out, '.well-known/did.json'), 'utf8'));
    expect(verifyDocumentSignature(manifest, didDoc.verificationMethod[0].publicKeyPem)).toBe(true);
    expect(manifest.photos).toHaveLength(2);
    for (const photo of manifest.photos) {
      expect(sha256Hex(fs.readFileSync(path.join(out, photo.image.url)))).toBe(photo.image.sha256);
      expect(sha256Hex(fs.readFileSync(path.join(out, photo.thumbnail.url)))).toBe(photo.thumbnail.sha256);
    }
    const albumsDoc = JSON.parse(fs.readFileSync(path.join(out, 'api/albums.json'), 'utf8'));
    expect(albumsDoc.albums[0].manifestUrl).toBe(`media/albums/${album.id}/manifest.json`);
    expect(fs.existsSync(path.join(out, 'README.md'))).toBe(true);
    expect(fs.existsSync(path.join(out, 'media/albums/old/stale.jpg'))).toBe(false);

    // Replace the first photo's image: new file published, old one gone, same photo id
    const [first, second] = manifest.photos;
    const replacement = path.join(tempRoot, 'new.jpg');
    fs.writeFileSync(replacement, makePhoneJpeg(64, 48, 1, 200));
    await replacePhotoImage(site.db, site.library, first.id, replacement);
    site.publisher.publishToLocalDirectory(out);
    const afterReplace = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const replaced = afterReplace.photos.find((p: { id: string }) => p.id === first.id);
    expect(replaced.image.sha256).not.toBe(first.image.sha256);
    expect(fs.existsSync(path.join(out, first.image.url))).toBe(false);
    expect(fs.existsSync(path.join(out, replaced.image.url))).toBe(true);
    expect(site.library.resolveLocalUrl(first.image.url) && fs.existsSync(site.library.resolveLocalUrl(first.image.url)!)).toBe(false);

    // Remove the second photo
    deletePhotoWithFiles(site.db, site.library, second.id);
    site.publisher.publishToLocalDirectory(out);
    const afterDelete = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(afterDelete.photos.map((p: { id: string }) => p.id)).toEqual([first.id]);
    expect(fs.existsSync(path.join(out, second.image.url))).toBe(false);
    expect(fs.existsSync(path.join(out, 'README.md'))).toBe(true);
    site.db.close();
  });

  it('uploads only changes to a remote folder and deletes only files Studio published', async () => {
    const site = makeSite('bob');
    const album = site.db.createAlbum({ title: 'Remote' });
    const photoFile = path.join(tempRoot, 'r.jpg');
    fs.writeFileSync(photoFile, makePhoneJpeg(40, 30, 1));
    await importPhotosIntoAlbum(site.db, site.library, album.id, [photoFile]);

    const remote = new Map<string, Buffer>([['notes/keep.txt', Buffer.from('user file')]]);
    const uploads: string[] = [];
    const target = {
      upload: async (localFile: string, relPath: string) => {
        uploads.push(relPath);
        remote.set(relPath, fs.readFileSync(localFile));
      },
      remove: async (relPath: string) => {
        remote.delete(relPath);
      },
    };
    const publishOnce = async () => {
      const staging = fs.mkdtempSync(path.join(tempRoot, 'stage-'));
      site.generator.generateToDirectory(staging);
      const files = hashStagedFiles(staging);
      const owned = [...remote.keys()];
      const plan = planSync(files, site.db.getPublishLedger('ftp://test'), owned);
      return applySyncPlan(site.db, 'ftp://test', staging, plan, target);
    };

    const first = await publishOnce();
    expect(first.removed).toBe(0);
    const photoPaths = [...remote.keys()].filter((p) => p.endsWith('.jpg'));
    expect(photoPaths).toHaveLength(2); // web copy + thumbnail
    // Media goes up before the pages that reference it
    expect(uploads.findIndex((p) => p.endsWith('.jpg'))).toBeLessThan(uploads.indexOf('index.html'));

    uploads.length = 0;
    await publishOnce();
    expect(uploads.filter((p) => p.endsWith('.jpg'))).toEqual([]); // unchanged photos not re-sent

    const photoId = site.db.getAlbums()[0].photos[0].id;
    deletePhotoWithFiles(site.db, site.library, photoId);
    const third = await publishOnce();
    expect(third.removed).toBeGreaterThanOrEqual(2);
    expect([...remote.keys()].some((p) => p.endsWith('.jpg'))).toBe(false);
    expect(remote.has('notes/keep.txt')).toBe(true);
    site.db.close();
  });

  it('pushes only changed files to GitHub and removes deleted photos from the branch', async () => {
    // A tiny in-memory GitHub: refs, commits, flat trees and blobs
    const blobs = new Map<string, Buffer>();
    const trees = new Map<string, Map<string, string>>();
    const commits = new Map<string, { tree: string }>();
    const refs = new Map<string, string>();
    let counter = 0;
    const newId = () => `id${++counter}`;
    const readme = Buffer.from('# my repo');
    const readmeSha = gitBlobSha(readme);
    blobs.set(readmeSha, readme);
    trees.set('t0', new Map([['README.md', readmeSha]]));
    commits.set('c0', { tree: 't0' });
    refs.set('gh-pages', 'c0');
    const blobPosts: string[] = [];
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const route = new URL(url).pathname.replace('/repos/o/r', '');
      const method = init?.method || 'GET';
      const body = init?.body ? JSON.parse(init.body) : {};
      if (route === '' && method === 'GET') return json(200, { default_branch: 'main', permissions: { push: true } });
      if (route.startsWith('/git/ref/heads/')) {
        const sha = refs.get(decodeURIComponent(route.slice('/git/ref/heads/'.length)));
        return sha ? json(200, { object: { sha } }) : json(404, {});
      }
      if (route.startsWith('/git/commits/') && method === 'GET') {
        return json(200, { tree: { sha: commits.get(route.slice('/git/commits/'.length))!.tree } });
      }
      if (route.startsWith('/git/trees/') && method === 'GET') {
        const tree = trees.get(route.slice('/git/trees/'.length))!;
        return json(200, { truncated: false, tree: [...tree].map(([p, sha]) => ({ path: p, type: 'blob', sha })) });
      }
      if (route === '/git/blobs') {
        const content = Buffer.from(body.content, 'base64');
        const sha = gitBlobSha(content);
        blobs.set(sha, content);
        blobPosts.push(sha);
        return json(201, { sha });
      }
      if (route === '/git/trees') {
        const tree = new Map(trees.get(body.base_tree)!);
        for (const entry of body.tree) {
          if (entry.sha === null) tree.delete(entry.path);
          else tree.set(entry.path, entry.sha);
        }
        const id = newId();
        trees.set(id, tree);
        return json(201, { sha: id });
      }
      if (route === '/git/commits') {
        const id = newId();
        commits.set(id, { tree: body.tree });
        return json(201, { sha: id });
      }
      if (route.startsWith('/git/refs/heads/')) {
        refs.set(decodeURIComponent(route.slice('/git/refs/heads/'.length)), body.sha);
        return json(200, {});
      }
      if (route === '/pages') return json(409, {});
      return json(404, { message: `unhandled ${method} ${route}` });
    });
    const branchFiles = () => trees.get(commits.get(refs.get('gh-pages')!)!.tree)!;

    const site = makeSite('carol');
    const settings = { ...site.db.getProfile().publishSettings, githubOwner: 'o', githubRepo: 'r', githubBranch: 'gh-pages', githubToken: 'tok' };
    const album = site.db.createAlbum({ title: 'GH' });
    const f = path.join(tempRoot, 'g.jpg');
    fs.writeFileSync(f, makePhoneJpeg(40, 30, 1));
    await importPhotosIntoAlbum(site.db, site.library, album.id, [f]);
    const photo = site.db.getAlbums()[0].photos[0];

    const first = await site.publisher.publishToGitHubPages(settings, fs.mkdtempSync(path.join(tempRoot, 'gh-')));
    expect(first.success).toBe(true);
    expect(branchFiles().has(photo.url)).toBe(true);
    expect(branchFiles().has(photo.thumbUrl)).toBe(true);
    expect(branchFiles().has(`media/albums/${album.id}/manifest.json`)).toBe(true);
    expect(branchFiles().has('README.md')).toBe(true);

    blobPosts.length = 0;
    const second = await site.publisher.publishToGitHubPages(settings, fs.mkdtempSync(path.join(tempRoot, 'gh-')));
    expect(second.success).toBe(true);
    const photoBlob = gitBlobSha(fs.readFileSync(site.library.resolveLocalUrl(photo.url)!));
    expect(blobPosts).not.toContain(photoBlob); // unchanged photo not uploaded again

    deletePhotoWithFiles(site.db, site.library, photo.id);
    const third = await site.publisher.publishToGitHubPages(settings, fs.mkdtempSync(path.join(tempRoot, 'gh-')));
    expect(third.success).toBe(true);
    expect(third.removed).toBeGreaterThanOrEqual(2);
    expect(branchFiles().has(photo.url)).toBe(false);
    expect(branchFiles().has(photo.thumbUrl)).toBe(false);
    expect(branchFiles().has('README.md')).toBe(true);
    site.db.close();
  });

  it('upgrades photos imported before the Media Library, once', async () => {
    const site = makeSite('dave');
    const album = site.db.createAlbum({ title: 'Old' });
    const legacyDir = path.join(site.library.rootDir, 'albums', album.id);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'photo-123.jpg'), makePhoneJpeg(100, 80, 1));
    site.db.addPhotoToAlbum({ albumId: album.id, url: `media/albums/${album.id}/photo-123.jpg` });

    expect(await optimizeLegacyPhotos(site.db, site.library)).toBe(1);
    const photo = site.db.getAlbums()[0].photos[0];
    expect(photo.sha256).toBeTruthy();
    expect(photo.url).not.toContain('photo-123');
    expect(fs.existsSync(path.join(legacyDir, 'photo-123.jpg'))).toBe(false);
    expect(await optimizeLegacyPhotos(site.db, site.library)).toBe(0);
    site.db.close();
  });

  it('lets friends see replaced and removed photos when they sync', async () => {
    const owner = makeSite('erin');
    const album = owner.db.createAlbum({ title: 'Shared', postToFeed: true });
    const files = [0, 1].map((n) => {
      const f = path.join(tempRoot, `s${n}.jpg`);
      fs.writeFileSync(f, makePhoneJpeg(32, 32, 1, n * 70));
      return f;
    });
    await importPhotosIntoAlbum(owner.db, owner.library, album.id, files);
    const out = path.join(tempRoot, 'erin-site');
    owner.publisher.publishToLocalDirectory(out);

    const friend = makeSite('frank');
    const crawler = new RingCrawler(friend.db);
    await crawler.crawlFriendSite('https://erin.example', out);
    const [keep, drop] = owner.db.getAlbums()[0].photos;
    expect(friend.db.getFeedAlbumPhotos(album.canonicalUrl)).toHaveLength(2);

    const replacement = path.join(tempRoot, 'swap.jpg');
    fs.writeFileSync(replacement, makePhoneJpeg(32, 32, 1, 222));
    await replacePhotoImage(owner.db, owner.library, keep.id, replacement);
    deletePhotoWithFiles(owner.db, owner.library, drop.id);
    owner.publisher.publishToLocalDirectory(out);
    await crawler.crawlFriendSite('https://erin.example', out);

    const photos = friend.db.getFeedAlbumPhotos(album.canonicalUrl);
    expect(photos).toHaveLength(1);
    expect(photos[0].canonicalUrl).toBe(keep.canonicalUrl);
    expect(photos[0].mediaUrl).toContain(owner.db.getAlbums()[0].photos[0].sha256!.slice(0, 20));
    owner.db.close();
    friend.db.close();
  });
});

describe('History window: published archives, feed window, conditional sync, saved posts', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-history-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  const DAY = 86400000;
  const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
  /** Moves an item (or a feed row) back in time; tests only. */
  const raw = (db: StudioDatabase) => (db as unknown as { db: { prepare(sql: string): { run(...args: unknown[]): unknown } } }).db;
  const backdate = (db: StudioDatabase, id: string, iso: string) => raw(db).prepare('UPDATE items SET created_at = ? WHERE id = ?').run(iso, id);

  /** Alice with 70 posts: 40 from the last 40 days and 30 from 100–390 days ago. */
  const makeAlice = () => {
    const dir = path.join(tempRoot, 'alice');
    const db = new StudioDatabase(dir, 'alice.sqlite');
    db.updateProfile({ siteUrl: 'https://alice.ring.test', displayName: 'Alice' });
    const posts: Array<{ id: string; canonicalUrl: string; createdAt: string }> = [];
    for (let i = 0; i < 70; i++) {
      const post = db.createItem({ type: 'post', commentary: `Post number ${i} <b>bold?</b>` });
      const createdAt = i < 40 ? daysAgo(i) : daysAgo(100 + (i - 40) * 10);
      backdate(db, post.id, createdAt);
      posts.push({ id: post.id, canonicalUrl: post.canonicalUrl, createdAt });
    }
    return { db, dir, posts };
  };

  it('publishes recent items in items.json and older ones in signed, stable monthly archives', () => {
    const { db, dir } = makeAlice();
    const out = path.join(dir, 'out');
    new StaticSiteGenerator(db).generateToDirectory(out);
    const didDoc = JSON.parse(fs.readFileSync(path.join(out, '.well-known/did.json'), 'utf8'));
    const key = didDoc.verificationMethod[0].publicKeyPem;
    const items = JSON.parse(fs.readFileSync(path.join(out, 'api/items.json'), 'utf8'));
    expect(verifyDocumentSignature(items, key)).toBe(true);
    expect(items.items).toHaveLength(50); // 40 within 90 days, topped up to the 50 newest
    expect(items.archive.since).toBe(items.items[49].createdAt);
    const months = items.archive.months as Array<{ month: string; url: string; count: number }>;
    expect(months.reduce((n, m) => n + m.count, 0)).toBe(20);
    const archived: string[] = [];
    for (const m of months) {
      expect(m.url).toBe(`/api/archive/items-${m.month}.json`);
      const doc = JSON.parse(fs.readFileSync(path.join(out, m.url), 'utf8'));
      expect(verifyDocumentSignature(doc, key)).toBe(true);
      expect(doc.items.every((i: { createdAt: string }) => i.createdAt.startsWith(m.month))).toBe(true);
      archived.push(...doc.items.map((i: { id: string }) => i.id));
    }
    expect(new Set([...items.items.map((i: { id: string }) => i.id), ...archived]).size).toBe(70);

    // Unchanged months are byte-identical on the next publish (no re-upload); Studio still sees all 70
    const before = months.map((m) => fs.readFileSync(path.join(out, m.url), 'utf8'));
    new StaticSiteGenerator(db).generateToDirectory(out);
    expect(months.map((m) => fs.readFileSync(path.join(out, m.url), 'utf8'))).toEqual(before);
    expect(db.buildSignedSiteBundle().items.items).toHaveLength(70);
    expect(db.buildSignedSiteBundle().archives).toBeUndefined();
    db.close();
  });

  it('shows Older posts on the page and loads a month in the page layout', async () => {
    const { db } = makeAlice();
    for (const theme of ['neo-webring', 'xtraspecial'] as ProfileTheme[]) {
      db.updateProfile({ theme });
      const generator = new StaticSiteGenerator(db);
      const bundle = db.buildSignedSiteBundle({ publish: true });
      expect(generator.buildStandaloneProfileHtml(bundle)).not.toContain('window.__WEBRING_ARCHIVES__ ='); // fetched, not embedded
      const preview = generator.buildStandaloneProfileHtml(bundle, { preview: true });
      expect(preview).toContain('window.__WEBRING_ARCHIVES__ =');

      // A small DOM stand-in that can click a month button
      const scripts = [...preview.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      const appended: Array<{ innerHTML: string }> = [];
      const listeners: Array<(ev: unknown) => unknown> = [];
      const root = {
        innerHTML: '',
        addEventListener: (_type: string, fn: (ev: unknown) => unknown) => listeners.push(fn),
        querySelectorAll: () => [],
        querySelector: (sel: string) => (sel === '[data-archive-list]' ? { appendChild: (el: { innerHTML: string }) => appended.push(el) } : null),
      };
      const windowStub: Record<string, unknown> = { location: { protocol: 'file:' } };
      const context = vm.createContext({
        window: windowStub,
        document: {
          body: { className: '', setAttribute: () => undefined, removeAttribute: () => undefined, style: { setProperty: () => undefined, removeProperty: () => '' } },
          getElementById: (id: string) => (id === 'profile-root' ? root : null),
          addEventListener: () => undefined,
          createElement: () => ({ setAttribute: () => undefined, className: '', innerHTML: '' }),
        },
        URLSearchParams,
        console,
        setTimeout,
        parent: { postMessage: () => undefined },
      });
      for (const code of scripts) vm.runInContext(code, context);
      await new Promise((r) => setTimeout(r, 20));
      expect(root.innerHTML).toContain('Older posts');
      const month = bundle.items.archive!.months[0];
      expect(root.innerHTML).toContain(`data-archive-url="${month.url}"`);
      const button = {
        disabled: false,
        classList: { add: () => undefined },
        setAttribute: () => undefined,
        getAttribute: (name: string) => (name === 'data-archive-url' ? month.url : 'That month'),
      };
      for (const fn of listeners) {
        await fn({ target: { closest: (sel: string) => (sel === '[data-archive-url]' ? button : null) } });
      }
      expect(appended).toHaveLength(1);
      expect(appended[0].innerHTML).toContain('That month');
      expect(appended[0].innerHTML).toContain('Post number');
      expect(appended[0].innerHTML).not.toContain('<b>bold?</b>');
      expect(appended[0].innerHTML).toContain(theme === 'xtraspecial' ? 'tw-row' : 'card-surface');
    }
    db.close();
  });

  it('keeps a friend\'s archived posts and old comments, and still prunes deletions inside their window', async () => {
    const alice = makeAlice();
    const out = path.join(alice.dir, 'out');
    new StaticSiteGenerator(alice.db).generateToDirectory(out);
    const bobDb = new StudioDatabase(path.join(tempRoot, 'bob'), 'bob.sqlite');
    bobDb.updateProfile({ siteUrl: 'https://bob.ring.test', displayName: 'Bob' });
    bobDb.setFeedRetentionDays(0);

    // Bob's feed already had an archived Alice post, a since-deleted recent one, and an old comment of hers on his post
    const archivedPost = alice.posts[69];
    const feedRow = (canonicalUrl: string, createdAt: string) => ({
      friendSiteUrl: 'https://alice.ring.test', friendName: 'Alice', friendAvatarUrl: '', friendDid: 'did:web:alice.ring.test',
      entryType: 'post' as const, title: 't', canonicalUrl, targetUrl: canonicalUrl, commentary: '', mediaUrl: '', tags: [],
      createdAt, verifiedSignature: true,
    });
    bobDb.upsertNetworkFeedEntry(feedRow(archivedPost.canonicalUrl, archivedPost.createdAt));
    bobDb.upsertNetworkFeedEntry(feedRow('https://alice.ring.test/api/items.json#item-item-gone', daysAgo(1)));
    bobDb.upsertEndorsement({
      targetCanonicalUrl: 'https://bob.ring.test/api/items.json#item-item-x', authorSiteUrl: 'https://alice.ring.test', authorName: 'Alice',
      authorAvatarUrl: '', type: 'comment', commentary: 'Nice!', sourceItemUrl: 'https://alice.ring.test/api/items.json#item-item-oldcomment',
      createdAt: daysAgo(300), verifiedSignature: true,
    });

    const result = await new RingCrawler(bobDb).crawlFriendSite('https://alice.ring.test', out);
    expect(result.verifiedSignature).toBe(true);
    const feedUrls = bobDb.getNetworkFeed().map((f) => f.canonicalUrl);
    expect(feedUrls).toContain(archivedPost.canonicalUrl);
    expect(feedUrls).not.toContain('https://alice.ring.test/api/items.json#item-item-gone');
    expect(bobDb.getEndorsements().some((e) => e.sourceItemUrl.endsWith('item-oldcomment'))).toBe(true);
    alice.db.close();
    bobDb.close();
  });

  it('keeps the feed to the chosen window, without touching saved posts or endorsements', async () => {
    const alice = makeAlice();
    const out = path.join(alice.dir, 'out');
    new StaticSiteGenerator(alice.db).generateToDirectory(out);
    const bobDir = path.join(tempRoot, 'bob');
    const bobDb = new StudioDatabase(bobDir, 'bob.sqlite');
    bobDb.updateProfile({ siteUrl: 'https://bob.ring.test', displayName: 'Bob' });
    expect(bobDb.getFeedRetentionDays()).toBe(90);

    await new RingCrawler(bobDb).crawlFriendSite('https://alice.ring.test', out);
    expect(bobDb.getNetworkFeed()).toHaveLength(40); // the 10 older posts in items.json are outside 90 days

    const library = new MediaLibrary(path.join(bobDir, 'media-store'));
    const keep = bobDb.getNetworkFeed().find((f) => f.createdAt < daysAgo(20))!;
    const saved = await savePost(bobDb, library, keep.canonicalUrl, { note: 'try this' });
    bobDb.setFetchValidators('https://alice.ring.test/api/items.json', 'https://alice.ring.test', { etag: '"v1"' });

    expect(bobDb.setFeedRetentionDays(7).pruned).toBe(33); // days 7–39
    expect(bobDb.getNetworkFeed().every((f) => f.createdAt >= daysAgo(7))).toBe(true);
    expect(bobDb.getSavedPosts()).toMatchObject([{ id: saved.id, note: 'try this', canonicalUrl: keep.canonicalUrl }]);
    expect(bobDb.getFetchValidators('https://alice.ring.test/api/items.json')).not.toBeNull(); // narrowing keeps the cache
    bobDb.setFeedRetentionDays(30);
    expect(bobDb.getFetchValidators('https://alice.ring.test/api/items.json')).toBeNull(); // widening downloads again
    alice.db.close();
    bobDb.close();
  });

  it('skips unchanged files using ETag / Last-Modified, and only remembers verified ones', async () => {
    const alice = makeAlice();
    const out = path.join(alice.dir, 'out');
    new StaticSiteGenerator(alice.db).generateToDirectory(out);
    const bobDb = new StudioDatabase(path.join(tempRoot, 'bob'), 'bob.sqlite');
    bobDb.updateProfile({ siteUrl: 'https://bob.ring.test', displayName: 'Bob' });
    const fileFor = (url: string) => path.join(out, new URL(url).pathname);
    const plain = async (url: string) => JSON.parse(fs.readFileSync(fileFor(url), 'utf8'));
    const sent: Array<{ url: string; validators: unknown }> = [];
    const conditional = async (url: string, validators: { etag: string; lastModified: string } | null) => {
      sent.push({ url, validators });
      if (validators?.etag === `"${path.basename(url)}"`) return { notModified: true as const };
      return { json: await plain(url), etag: `"${path.basename(url)}"`, lastModified: 'Mon, 26 Oct 2026 10:00:00 GMT' };
    };
    const crawler = new RingCrawler(bobDb, plain, conditional);

    const first = await crawler.crawlFriendSite('https://alice.ring.test');
    expect(first.success).toBe(true);
    expect(first.unchanged).toBeUndefined();
    expect(sent.every((s) => s.validators === null)).toBe(true);
    const feedSize = bobDb.getNetworkFeed().length;

    sent.length = 0;
    const second = await crawler.crawlFriendSite('https://alice.ring.test');
    expect(second.unchanged).toEqual([
      '/api/manifest.json',
      '/.well-known/did.json',
      '/api/profile.json',
      '/api/albums.json',
      '/api/items.json',
      '/api/connections.json',
    ]);
    expect(second.verifiedSignature).toBe(true); // checked again from the saved copies
    // The manifest is unchanged, so its fingerprints say nothing else needs asking for
    expect(sent).toEqual([
      {
        url: 'https://alice.ring.test/api/manifest.json',
        validators: { etag: '"manifest.json"', lastModified: 'Mon, 26 Oct 2026 10:00:00 GMT' },
      },
    ]);
    expect(bobDb.getNetworkFeed()).toHaveLength(feedSize); // nothing reprocessed or pruned
    alice.db.close();
    bobDb.close();
  });

  it('saves a private copy of a friend\'s post with its image, never published, removed on unsave', async () => {
    const bobDir = path.join(tempRoot, 'bob');
    const bobDb = new StudioDatabase(bobDir, 'bob.sqlite');
    bobDb.updateProfile({ siteUrl: 'https://bob.ring.test', displayName: 'Bob' });
    const library = new MediaLibrary(path.join(bobDir, 'media-store'));
    const url = 'https://alice.ring.test/api/items.json#item-item-recipe';
    bobDb.upsertNetworkFeedEntry({
      friendSiteUrl: 'https://alice.ring.test', friendName: 'Alice', friendAvatarUrl: '', friendDid: 'did:web:alice.ring.test',
      entryType: 'post', title: 'Pancakes', canonicalUrl: url, targetUrl: url, commentary: '## Recipe\n\n- flour', tags: ['food'],
      mediaUrl: 'https://alice.ring.test/media/pancakes.jpg', createdAt: daysAgo(3), verifiedSignature: true,
    });
    const pixels = Buffer.alloc(64 * 48 * 4, 200);
    const jpeg = jpegJs.encode({ data: pixels, width: 64, height: 48 }, 90).data;
    const fetched: string[] = [];
    const saved = await savePost(bobDb, library, url, {
      fetchImage: async (u) => {
        fetched.push(u);
        return { body: Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 12]), Buffer.from('GPS-SECRET'), jpeg.subarray(2)]), contentType: 'image/jpeg' };
      },
    });
    expect(fetched).toEqual(['https://alice.ring.test/media/pancakes.jpg']);
    expect(saved).toMatchObject({ title: 'Pancakes', commentary: '## Recipe\n\n- flour', tags: ['food'], verifiedSignature: true });
    expect(saved.localMediaUrl).toMatch(/^media\/saved\/[0-9a-f]{20}\.jpg$/);
    const file = library.resolveLocalUrl(saved.localMediaUrl)!;
    expect(fs.readFileSync(file).includes(Buffer.from('GPS-SECRET'))).toBe(false);
    expect((await savePost(bobDb, library, url)).id).toBe(saved.id); // saving twice keeps one copy

    // Survives the friend leaving the feed and library clean-up; never published
    raw(bobDb).prepare('DELETE FROM network_feed').run();
    cleanUpLibrary(bobDb, library);
    expect(fs.existsSync(file)).toBe(true);
    expect(bobDb.getLocalMediaReferences().urls.has(saved.localMediaUrl)).toBe(false);
    const out = path.join(bobDir, 'out');
    new StaticSiteGenerator(bobDb, path.join(bobDir, 'media-store')).generateToDirectory(out);
    expect(fs.existsSync(path.join(out, saved.localMediaUrl))).toBe(false);
    expect(fs.readFileSync(path.join(out, 'api/items.json'), 'utf8')).not.toContain('Pancakes');

    unsavePost(bobDb, library, saved.id);
    expect(bobDb.getSavedPosts()).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
    // A failed image download still saves the post
    bobDb.upsertNetworkFeedEntry({
      friendSiteUrl: 'https://alice.ring.test', friendName: 'Alice', friendAvatarUrl: '', friendDid: '', entryType: 'photo', title: 'Gone',
      canonicalUrl: 'https://alice.ring.test/api/albums.json#photo-1', targetUrl: '', commentary: '', tags: [],
      mediaUrl: 'https://alice.ring.test/media/gone.jpg', createdAt: daysAgo(1), verifiedSignature: false,
    });
    const noImage = await savePost(bobDb, library, 'https://alice.ring.test/api/albums.json#photo-1', {
      fetchImage: async () => {
        throw new Error('404');
      },
    });
    expect(noImage.localMediaUrl).toBe('');
    bobDb.close();
  });
});

describe('Media Library references', () => {
  it('keeps and publishes post images and covers that live in the library', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-mediaref-'));
    try {
      const db = new StudioDatabase(tempRoot, 'r.sqlite');
      const mediaDir = path.join(tempRoot, 'media-store');
      const library = new MediaLibrary(mediaDir);
      const postImage = path.join(mediaDir, 'albums', 'wall-posts', 'post.jpg');
      fs.mkdirSync(path.dirname(postImage), { recursive: true });
      fs.writeFileSync(postImage, 'jpeg bytes');
      fs.writeFileSync(path.join(mediaDir, 'albums', 'wall-posts', 'orphan.jpg'), 'unused');
      db.createItem({ type: 'post', title: 'With image', commentary: '', mediaUrl: 'media/albums/wall-posts/post.jpg' });

      expect(cleanUpLibrary(db, library)).toBe(1); // only the orphan
      expect(fs.existsSync(postImage)).toBe(true);
      const out = path.join(tempRoot, 'out');
      new StaticSiteGenerator(db, mediaDir).generateToDirectory(out);
      expect(fs.existsSync(path.join(out, 'media/albums/wall-posts/post.jpg'))).toBe(true);
      db.close();
    } finally {
      removeTempDir(tempRoot);
    }
  });
});

/**
 * Runs the published page's scripts against a tiny fake DOM and returns what they render. By default
 * the page is opened from a file; pass `served` to open it over https with `files` as the host's JSON.
 */
const renderPage = async (html: string, served?: { files: Record<string, unknown> }) => {
  const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const root = { innerHTML: '', addEventListener: () => undefined, querySelectorAll: () => [] };
  const attrs = new Map<string, string>();
  const styles = new Map<string, string>();
  const body = {
    className: '',
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
    style: {
      setProperty: (k: string, v: string) => styles.set(k, v),
      removeProperty: (k: string) => {
        styles.delete(k);
        return '';
      },
    },
  };
  const windowStub: Record<string, unknown> = { location: { protocol: served ? 'https:' : 'file:' } };
  const fetch = async (url: string) => {
    const doc = served?.files[url];
    return { ok: doc !== undefined, json: async () => JSON.parse(JSON.stringify(doc)) };
  };
  const context = vm.createContext({
    window: windowStub,
    document: {
      body,
      getElementById: (id: string) => (id === 'profile-root' ? root : null),
      addEventListener: () => undefined,
      createElement: () => ({ setAttribute: () => undefined }),
    },
    URL,
    URLSearchParams,
    console,
    setTimeout,
    fetch,
    parent: { postMessage: () => undefined },
  });
  windowStub.document = (context as { document: unknown }).document;
  for (const code of scripts) {
    // `window.__WEBRING_BUNDLE__ = …` must land on the window stub
    vm.runInContext(code.replace(/^\s*window\./, 'window.'), context);
  }
  await new Promise((r) => setTimeout(r, 20)); // let the async page script finish
  return { html: root.innerHTML, attrs, styles };
};

describe('Site Design (look & feel, page layout)', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-design-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  const blockOrder = (html: string) => [...html.matchAll(/data-block="([a-z]+)"/g)].map((m) => m[1]);

  it('renders the default layout like the page did before layouts existed', async () => {
    const db = new StudioDatabase(tempRoot, 'd.sqlite');
    db.createAlbum({ title: 'Trips' });
    db.createItem({ type: 'post', title: 'Hello', commentary: '' });
    const page = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
    expect(blockOrder(page.html)).toEqual(['albums', 'items']); // no public friends, no guestbook configured
    expect(page.html).toContain('📸 Photo Albums');
    expect(page.html).toContain('✨ Shared Items &amp; Things I Like');
    db.close();
  });

  it('follows a custom layout: order, hidden blocks, titles, text with tables, unknown blocks dropped', async () => {
    const db = new StudioDatabase(tempRoot, 'c.sqlite');
    db.createItem({ type: 'post', title: 'My post', commentary: '' });
    db.createItem({ type: 'recommendation', title: 'A great book', commentary: '' });
    db.updateProfile({
      layout: [
        { id: 'intro', type: 'text', visible: true, title: 'About me', options: { markdown: '**Hi!**\n\n| Year | Event |\n|---|---|\n| 2026 | Joined |\n\n<script>alert(1)</script>' } },
        { id: 'future', type: 'hologram', visible: true, options: {} },
        { id: 'recs', type: 'items', visible: true, title: 'Recommendations', options: { kinds: ['recommendation'] } },
        { id: 'albums', type: 'albums', visible: false, options: { style: 'grid' } },
        { id: 'links', type: 'links', visible: true, title: '', options: { links: [{ label: 'Blog', url: 'https://blog.example' }, { label: 'Bad', url: 'javascript:alert(1)' }] } },
      ] as unknown as LayoutBlock[],
    });
    expect(db.getProfile().layout!.map((b) => b.id)).toEqual(['intro', 'recs', 'albums', 'links']);

    const page = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
    expect(blockOrder(page.html)).toEqual(['text', 'items', 'links']);
    expect(page.html).toContain('<h2 class="text-2xl font-bold mb-4 flex items-center gap-2">About me</h2>');
    expect(page.html).toContain('<table><thead><tr><th>Year</th><th>Event</th></tr></thead>');
    expect(page.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page.html).not.toContain('<script>alert(1)');
    expect(page.html).toContain('A great book');
    expect(page.html).not.toContain('My post'); // only recommendations in that block
    expect(page.html).toContain('https://blog.example');
    expect(page.html).toContain('#blocked-unsafe-url');
    db.close();
  });

  it('signs appearance and layout into profile.json and applies the look & feel', async () => {
    const db = new StudioDatabase(tempRoot, 'a.sqlite');
    db.updateProfile({
      appearance: { accent: '#ff6600', font: 'serif', corners: 'sharp', avatarShape: 'circle', bannerHeight: 'nope' } as unknown as Appearance,
      layout: [],
    });
    const profile = db.getProfile();
    expect(profile.appearance).toEqual({ accent: '#ff6600', font: 'serif', corners: 'sharp', avatarShape: 'circle' });
    expect(profile.layout).toEqual([]);

    const out = path.join(tempRoot, 'out');
    new StaticSiteGenerator(db).generateToDirectory(out);
    const published = JSON.parse(fs.readFileSync(path.join(out, 'api/profile.json'), 'utf8'));
    const didDoc = JSON.parse(fs.readFileSync(path.join(out, '.well-known/did.json'), 'utf8'));
    expect(verifyDocumentSignature(published, didDoc.verificationMethod[0].publicKeyPem)).toBe(true);
    expect(published.appearance.accent).toBe('#ff6600');
    expect(published.layout).toEqual([]);

    const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    expect(html).toMatch(/<body[^>]*data-font="serif"[^>]*data-corners="sharp"/);
    const page = await renderPage(html);
    expect(page.attrs.get('data-avatar')).toBe('circle');
    expect(page.styles.get('--accent')).toBe('#ff6600');
    expect(blockOrder(page.html)).toEqual([]); // an emptied layout stays empty
    db.close();
  });

  it('keeps preview-only extras out of the published page', () => {
    const db = new StudioDatabase(tempRoot, 'p.sqlite');
    const generator = new StaticSiteGenerator(db);
    const bundle = db.buildSignedSiteBundle();
    const published = generator.buildStandaloneProfileHtml(bundle);
    const preview = generator.buildStandaloneProfileHtml(bundle, { preview: true });
    for (const marker of ['<base href="studio-media://local/"', 'studio-media:', 'webring-preview-deeplink']) {
      expect(published).not.toContain(marker);
      expect(preview).toContain(marker);
    }
    db.close();
  });

  it('parses friends’ profiles leniently', () => {
    const parsed = ProfileDocumentSchema.parse({
      did: 'did:web:x.example',
      siteUrl: 'https://x.example',
      handle: 'x',
      displayName: 'X',
      updatedAt: new Date().toISOString(),
      appearance: { accent: 'red', font: 'comic-sans', corners: 'soft' },
      layout: [{ id: 'a', type: 'text', options: { markdown: 'hi' } }, { nonsense: true }, 'string'],
    });
    expect(parsed.appearance).toEqual({ corners: 'soft' });
    expect(parsed.layout!.map((b) => b.id)).toEqual(['a']);
    expect(parseLayout('not an array')).toEqual([]);
  });

  it('renders Markdown safely', () => {
    expect(renderMarkdown('[x](javascript:alert(1)) [y](data:text/html,hi) [z](//evil.example)')).not.toMatch(/href=/);
    expect(renderMarkdown('<img src=x onerror=alert(1)>')).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>');
    expect(renderMarkdown('[site](https://a.example)')).toContain('<a href="https://a.example" target="_blank" rel="noopener noreferrer">site</a>');
    expect(renderMarkdown('- a\n- b')).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(renderMarkdown('# Title')).toBe('<h2>Title</h2>');
    // It must work as embedded, standalone source
    const standalone = new Function(`return ${renderMarkdown.toString()}`)() as (s: string) => string;
    expect(standalone('**b**')).toBe('<p><strong>b</strong></p>');
  });

  describe('social-style templates', () => {
    const XSS = '<img src=x onerror=alert(1)>';
    const setUp = (file: string, theme: ProfileTheme) => {
      const db = new StudioDatabase(tempRoot, file);
      const album = db.createAlbum({ title: 'Gallery', display: 'expanded', postToFeed: false });
      db.addPhotoToAlbum({ albumId: album.id, url: 'media/albums/a1/p.jpg' });
      const trips = db.createAlbum({ title: 'Trips', display: 'card', postToFeed: true });
      for (let i = 0; i < 5; i++) db.addPhotoToAlbum({ albumId: trips.id, url: `media/albums/t1/p${i}.jpg` });
      db.createItem({ type: 'post', title: 'Hello world', commentary: XSS, mediaUrl: 'media/albums/wall-posts/x.jpg' });
      db.createItem({ type: 'recommendation', title: 'A great book', commentary: 'Read it' });
      db.updateProfile({
        theme,
        bio: XSS,
        layout: [
          { id: 'links', type: 'links', visible: true, title: 'Find me', options: { links: [{ label: 'Blog', url: 'https://blog.example' }] } },
          { id: 'albums', type: 'albums', visible: true, options: { style: 'grid' } },
          { id: 'items', type: 'items', visible: true, options: { kinds: ['post', 'recommendation'] } },
          { id: 'hidden', type: 'text', visible: false, options: { markdown: 'secret block' } },
        ],
      });
      return db;
    };
    const shellMarkers: Array<[ProfileTheme, string, string[]]> = [
      ['facepace', 'sidebar', ['fp-topbar', 'fp-post', 'data-region="aside"', '+ Add friend']],
      ['tweetdeck', 'deck', ['td-deck', 'data-region="column"', 'tw-row']],
      ['xtraspecial', 'rails', ['xs-left', 'xs-right', 'tw-row', 'data-region="nav"']],
      ['instapick', 'grid', ['ip-highlights', 'tpl-grid', 'tpl-tile']],
      ['tiktalk', 'reel', ['tt-reel', 'tt-card', 'tt-rail']],
    ];

    for (const [theme, shell, markers] of shellMarkers) {
      it(`renders ${theme} as the ${shell} arrangement, safely`, async () => {
        const db = setUp(`${theme}.sqlite`, theme);
        const html = new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle());
        expect(html).toMatch(new RegExp(`<body class="theme-${theme} shell-${shell}`));
        const page = await renderPage(html);
        expect(page.html).toContain(`data-shell="${shell}"`);
        for (const marker of markers) expect(page.html).toContain(marker);
        // Sidebar and deck show "links" first; the others place sidebar blocks after the main column
        const sideFirst = shell === 'sidebar' || shell === 'deck';
        expect(blockOrder(page.html)).toEqual(sideFirst ? ['links', 'albums', 'items'] : ['albums', 'items', 'links']);
        expect(page.html).toContain('Hello world');
        expect(page.html).toContain('A great book');
        expect(page.html).toContain('https://blog.example');
        expect(page.html).not.toContain('secret block');
        expect(page.html).not.toContain('<img src=x');
        expect(page.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        db.close();
      });
    }

    it('puts sidebar blocks in the sidebar and the rest in the main column', async () => {
      const db = setUp('regions.sqlite', 'facepace');
      const page = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
      const aside = page.html.slice(page.html.indexOf('data-region="aside"'), page.html.indexOf('data-region="main"'));
      expect(blockOrder(aside)).toEqual(['links']);
      expect(blockOrder(page.html.slice(page.html.indexOf('data-region="main"')))).toEqual(['albums', 'items']);
      db.close();
    });

    it('keeps the classic themes on the standard page', async () => {
      const db = setUp('classic.sqlite', 'minimal-zine');
      const page = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
      expect(page.html).not.toContain('data-shell=');
      expect(page.html).toContain('+ Add to Friend Ring');
      expect(blockOrder(page.html)).toEqual(['links', 'albums', 'items']);
      db.close();
    });

    it('renders profile bio as safe Markdown across classic and social-style templates', async () => {
      const mdBio =
        'Hello **world** with [a link](https://example.org) and [bad](javascript:alert(1))\n\n- item one\n- <img src=x onerror=alert(1)>';
      const themes: ProfileTheme[] = ['neo-webring', 'facepace', 'tweetdeck', 'xtraspecial', 'instapick', 'tiktalk'];
      for (const theme of themes) {
        const db = setUp(`bio-md-${theme}.sqlite`, theme);
        db.updateProfile({ bio: mdBio });
        const page = await renderPage(
          new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle())
        );
        expect(page.html).toContain('prose-block profile-bio');
        expect(page.html).toContain('<strong>world</strong>');
        expect(page.html).toContain('<a href="https://example.org" target="_blank" rel="noopener noreferrer">a link</a>');
        expect(page.html).toContain('<ul><li>item one</li><li>&lt;img src=x onerror=alert(1)&gt;</li></ul>');
        expect(page.html).not.toContain('javascript:alert');
        expect(page.html).not.toContain('<img src=x');
        db.close();
      }
    });

    describe('multi-column page base structures', () => {
      it('drops unknown pageStructure and block region values safely without dropping blocks', () => {
        const parsed = ProfileDocumentSchema.parse({
          did: 'did:web:layout.example',
          siteUrl: 'https://layout.example',
          handle: 'layout',
          displayName: 'Layout',
          updatedAt: new Date().toISOString(),
          appearance: { pageStructure: 'three-column-future', corners: 'soft' },
          layout: [
            { id: 'keep-me', type: 'text', visible: true, region: 'floating-orb', options: { markdown: 'still here' } },
            { id: 'aside-ok', type: 'friends', visible: true, region: 'aside', options: {} },
          ],
        });
        expect(parsed.appearance?.pageStructure).toBeUndefined();
        expect(parsed.appearance?.corners).toBe('soft');
        expect(parsed.layout?.map((b) => [b.id, b.region])).toEqual([
          ['keep-me', undefined],
          ['aside-ok', 'aside'],
        ]);
      });

      it('renders all 4 base structures across classic themes with DOM main-before-aside and empty-region collapse', async () => {
        const classicThemes: ProfileTheme[] = ['neo-webring', 'minimal-zine', 'cyber-terminal', 'cozy-scrapbook'];
        const structures = ['single', 'two-equal', 'sidebar-right', 'sidebar-left'] as const;

        for (const theme of classicThemes) {
          const db = setUp(`struct-${theme}.sqlite`, theme);
          for (const pageStructure of structures) {
            db.updateProfile({
              appearance: { pageStructure },
              layout: [
                { id: 'main-items', type: 'items', visible: true, region: 'main', options: { kinds: ['post'] } },
                { id: 'aside-links', type: 'links', visible: true, region: 'aside', title: 'Find me', options: { links: [{ label: 'Blog', url: 'https://blog.example' }] } },
              ],
            });
            const bundle = db.buildSignedSiteBundle();
            const html = new StaticSiteGenerator(db).buildStandaloneProfileHtml(bundle);
            const page = await renderPage(html);

            if (pageStructure === 'single') {
              expect(html).not.toMatch(/<body[^>]*data-structure=/);
              expect(page.html).not.toContain('page-columns-');
              expect(page.html).toContain('Hello world');
              expect(page.html).toContain('https://blog.example');
            } else {
              expect(html).toMatch(new RegExp(`<body[^>]*data-structure="${pageStructure}"`));
              expect(page.html).toContain(`page-columns-${pageStructure}`);
              const mainIdx = page.html.indexOf('data-region="main"');
              const asideIdx = page.html.indexOf('data-region="aside"');
              expect(mainIdx).toBeGreaterThan(-1);
              expect(asideIdx).toBeGreaterThan(mainIdx);
              expect(page.html.slice(mainIdx, asideIdx)).toContain('Hello world');
              expect(page.html.slice(asideIdx)).toContain('https://blog.example');
            }
          }

          // Empty secondary region collapses cleanly without rendering an empty <aside>
          db.updateProfile({
            appearance: { pageStructure: 'sidebar-right' },
            layout: [{ id: 'only-main', type: 'items', visible: true, region: 'main', options: { kinds: ['post'] } }],
          });
          const collapsedPage = await renderPage(
            new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle())
          );
          expect(collapsedPage.html).toContain('data-region="main"');
          expect(collapsedPage.html).not.toContain('data-region="aside"');
          expect(collapsedPage.html).not.toContain('page-columns-sidebar-right');
          db.close();
        }
      });

      it('rejects attribute/script injection in pageStructure and keeps CSP script hashes intact', async () => {
        const db = setUp('struct-xss.sqlite', 'neo-webring');
        const baselineBundle = db.buildSignedSiteBundle();
        const baselineHtml = new StaticSiteGenerator(db).buildStandaloneProfileHtml(baselineBundle);
        const countHashes = (doc: string) => (doc.match(/'sha256-[^']+'/g) || []).length;

        const evilBundle = {
          ...baselineBundle,
          profile: {
            ...baselineBundle.profile,
            appearance: {
              ...(baselineBundle.profile.appearance || {}),
              pageStructure: '"><script>alert(1)</script>' as any,
              font: '"><script>alert(2)</script>' as any,
            },
            layout: [
              { id: 'x', type: 'text' as const, visible: true, region: '"><script>alert(3)</script>' as any, options: { markdown: 'Safe' } },
            ],
          },
        };
        const html = new StaticSiteGenerator(db).buildStandaloneProfileHtml(evilBundle);
        expect(html).not.toContain('<script>alert(');
        expect(html).not.toMatch(/<body[^>]*data-structure=/);
        expect(countHashes(html)).toBe(countHashes(baselineHtml));

        const page = await renderPage(html);
        expect(page.html).not.toContain('<script>alert(');
        expect(page.html).toContain('Safe');
        db.close();
      });

      it('keeps untouched profile fingerprints stable and updates them when pageStructure changes', () => {
        const db = setUp('struct-fp.sqlite', 'neo-webring');
        const b1 = db.buildSignedSiteBundle({ publish: true });
        db.recordPublishedDocuments(b1);
        const b2 = db.buildSignedSiteBundle({ publish: true });
        expect(b1.manifest.documents?.profile?.sha256).toBe(b2.manifest.documents?.profile?.sha256);

        db.updateProfile({ appearance: { pageStructure: 'sidebar-left' } });
        const b3 = db.buildSignedSiteBundle({ publish: true });
        expect(b3.manifest.documents?.profile?.sha256).not.toBe(b1.manifest.documents?.profile?.sha256);
        expect(verifyDocumentSignature(b3.profile, b3.didDocument.verificationMethod[0].publicKeyPem)).toBe(true);
        db.close();
      });
    });

    it('falls back to Neo-Webring for an unknown theme, on the page and in a friend’s profile', async () => {
      const db = setUp('unknown.sqlite', 'tiktalk');
      const bundle = db.buildSignedSiteBundle();
      const odd = { ...bundle, profile: { ...bundle.profile, theme: 'hologram' as ProfileTheme } };
      const html = new StaticSiteGenerator(db).buildStandaloneProfileHtml(odd);
      expect(html).toContain('<body class="theme-neo-webring shell-stack');
      const page = await renderPage(html);
      expect(page.html).not.toContain('data-shell=');
      db.close();

      const parsed = ProfileDocumentSchema.parse({
        did: 'did:web:x.example',
        siteUrl: 'https://x.example',
        handle: 'x',
        displayName: 'X',
        updatedAt: new Date().toISOString(),
        theme: 'from-the-future',
      });
      expect(parsed.theme).toBe('neo-webring');
      expect(ProfileDocumentSchema.parse({ ...parsed, theme: 'instapick' }).theme).toBe('instapick');
    });

    it('marks photos and posts for the interactive viewer, and can leave the extras out', async () => {
      for (const theme of ['neo-webring', 'instapick', 'facepace'] as ProfileTheme[]) {
        const db = setUp(`viewer-${theme}.sqlite`, theme);
        const html = new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle());
        expect(html).toContain('function installPageEnhancements');
        const page = await renderPage(html); // no <dialog> in the harness: plain links stay
        const photo = db.getAlbums().find((a) => a.display === 'expanded')!.photos[0];
        expect(page.html).toContain(`data-lightbox data-photo-id="${photo.id}"`);
        expect(page.html).toMatch(/data-open-post="[^"]+"/);
        expect(page.html).not.toContain('Untitled Photo');
        db.close();
      }
      const db = setUp('viewer-off.sqlite', 'neo-webring');
      db.updateProfile({ appearance: { interactions: 'off' } });
      expect(db.getProfile().appearance).toEqual({ interactions: 'off' });
      const html = new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle());
      expect(html).not.toContain('function installPageEnhancements');
      expect(html).not.toContain('.wr-dialog');
      expect((await renderPage(html)).html).toContain('Hello world');
      db.close();
    });

    for (const theme of ['neo-webring', 'facepace', 'tweetdeck', 'xtraspecial', 'instapick', 'tiktalk'] as ProfileTheme[]) {
      it(`shows card albums as cards and posted albums in the timeline in ${theme}`, async () => {
        const db = setUp(`cards-${theme}.sqlite`, theme);
        const albums = db.getAlbums();
        const expandedPhoto = albums.find((a) => a.display === 'expanded')!.photos[0];
        const cardPhotos = albums.find((a) => a.title === 'Trips')!.photos;
        const { html } = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle({ publish: true })));
        expect(html).toContain('href="albums/trips/"');
        expect(html.match(/data-album-link="[^"]+"/g)!.length).toBeGreaterThanOrEqual(2);
        expect(html).toContain('+2');
        expect(html.replace(/data:image\/[^"']+/g, '')).not.toMatch(/\+0|\+-/);
        expect(html).toContain('data-photo-id="' + expandedPhoto.id + '"');
        expect(html).not.toContain('data-photo-id="' + cardPhotos[4].id + '"');
        db.close();
      });
    }

    it('leaves album posts out of item blocks that exclude posts', async () => {
      const db = setUp('no-album-posts.sqlite', 'neo-webring');
      db.updateProfile({ layout: [{ id: 'items', type: 'items', visible: true, options: { kinds: ['recommendation'] } }] });
      const { html } = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
      expect(html).toContain('A great book');
      expect(html).not.toContain('data-album-link');
      db.close();
    });

    it('draws a 1-photo and an empty album card without empty peek tiles', async () => {
      const db = new StudioDatabase(tempRoot, 'peek.sqlite');
      const one = db.createAlbum({ title: 'One', postToFeed: true });
      db.addPhotoToAlbum({ albumId: one.id, url: 'media/albums/o/p.jpg' });
      db.createAlbum({ title: 'Empty' });
      const { html } = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
      const peek = html.match(/<a href="albums\/one\/" class="album-peek[^"]*"[\s\S]*?<\/a>/)![0];
      expect(peek.match(/<img/g)).toHaveLength(1);
      expect(peek).not.toContain('+');
      const empty = html.match(/<a class="album-card" href="albums\/empty\/"[\s\S]*?<\/a>/)![0];
      expect(empty).not.toContain('<img');
      expect(empty).toContain('0 photos');
      db.close();
    });

    it('draws an empty posted album as a placeholder post, and never repeats the cover in the peek', async () => {
      const db = new StudioDatabase(tempRoot, 'peek-edge.sqlite');
      db.createAlbum({ title: 'Blank', postToFeed: true });
      const album = db.createAlbum({ title: 'Four', postToFeed: true });
      for (let i = 0; i < 4; i++) db.addPhotoToAlbum({ albumId: album.id, url: `media/albums/f/p${i}.jpg` });
      db.updateAlbum(album.id, { coverUrl: 'media/albums/f/p1.jpg' });
      const { html } = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
      const blank = html.match(/<a href="albums\/blank\/" class="album-peek[^"]*"[\s\S]*?<\/a>/)![0];
      expect(blank).not.toContain('<img');
      expect(blank).not.toContain('+');
      const peek = html.match(/<a href="albums\/four\/" class="album-peek[^"]*"[\s\S]*?<\/a>/)![0];
      expect(peek.match(/media\/albums\/f\/p1\.jpg/g)).toHaveLength(1);
      expect(peek.match(/<img/g)).toHaveLength(3);
      expect(peek).toContain('+1');
      db.close();
    });

    it('renders album descriptions as safe Markdown in every arrangement', async () => {
      for (const theme of ['neo-webring', 'facepace', 'instapick'] as ProfileTheme[]) {
        const db = new StudioDatabase(tempRoot, `album-md-${theme}.sqlite`);
        const album = db.createAlbum({
          title: 'Trip',
          display: 'expanded',
          description: '## Day one\n\nWe saw [the lake](https://lake.example) and:\n\n- hills\n- birds\n\n<script>alert(1)</script> [bad](javascript:alert(1))',
        });
        db.addPhotoToAlbum({ albumId: album.id, url: 'media/albums/a1/p.jpg' });
        db.updateProfile({ theme });
        const page = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
        expect(page.html).toContain('<h3>Day one</h3>');
        expect(page.html).toContain('<a href="https://lake.example" target="_blank" rel="noopener noreferrer">the lake</a>');
        expect(page.html).toContain('<ul><li>hills</li><li>birds</li></ul>');
        expect(page.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(page.html).not.toContain('<script>alert(1)');
        expect(page.html).not.toContain('javascript:alert');
        db.close();
      }
    });

    it('renders wall posts as safe Markdown, with plain-text titles and snippets', async () => {
      const body = '# Big news\n\nRead [the write-up](https://news.example) — it is **great**.\n\n- one\n- two\n\n<script>alert(1)</script> [x](javascript:alert(1))';
      for (const theme of ['neo-webring', 'xtraspecial', 'instapick'] as ProfileTheme[]) {
        const db = new StudioDatabase(tempRoot, `md-post-${theme}.sqlite`);
        db.updateProfile({ theme });
        const post = db.createItem({ type: 'post', commentary: body });
        expect(post.title).toBe('Big news');
        db.createItem({ type: 'like', title: 'A *starred* thing', targetUrl: 'https://thing.example', commentary: 'Plain **notes**' });
        const page = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
        expect(page.html).not.toContain('<script>alert(1)');
        expect(page.html).not.toContain('javascript:alert');
        if (theme === 'instapick') {
          // Tiles show a plain-text snippet
          expect(page.html).toContain('Read the write-up — it is great.');
        } else {
          // The heading is shown once, not repeated as a separate title
          expect(page.html).toContain('<h2>Big news</h2>');
          expect(page.html).not.toMatch(/<h4[^>]*>\s*<span>Big news<\/span>|<p class="font-bold">Big news<\/p>/);
          expect(page.html).toContain('<a href="https://news.example" target="_blank" rel="noopener noreferrer">the write-up</a>');
          expect(page.html).toContain('<ul><li>one</li><li>two</li></ul>');
          expect(page.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
          expect(page.html).toContain('Plain <strong>notes</strong>'); // all item commentaries render Markdown
        }
        db.close();
      }
      expect(markdownToPlainText('> **Hello** [there](https://x.example)\n\n| a | b |\n|---|---|\n| 1 | 2 |')).toBe('Hello there\n\n a b \n 1 2');
      const standalone = new Function(`return ${markdownToPlainText.toString()}`)() as (s: string) => string;
      expect(standalone('*hi*')).toBe('hi');
    });

    it('treats a post written before the site URL was set as the user\'s own post', async () => {
      const db = new StudioDatabase(tempRoot, 'placeholder.sqlite'); // starts on the placeholder URL
      const post = db.createItem({ type: 'post', title: 'Early post', commentary: 'Hi' });
      const like = db.createItem({ type: 'like', title: 'Elsewhere', targetUrl: 'https://other.example/x' });
      db.updateProfile({ siteUrl: 'https://me.example' });
      const items = db.getItems();
      const mine = items.find((i) => i.id === post.id)!;
      expect(mine.canonicalUrl).toBe(`https://me.example/api/items.json#item-${post.id}`);
      expect(mine.targetUrl).toBe(mine.canonicalUrl);
      expect(items.find((i) => i.id === like.id)!.targetUrl).toBe('https://other.example/x');
      const page = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
      expect(page.html).not.toContain('Early post ↗');
      db.close();
    });

    it('marks edited items on the page, in a classic theme and a template', async () => {
      for (const theme of ['neo-webring', 'facepace'] as ProfileTheme[]) {
        const db = new StudioDatabase(tempRoot, `edited-${theme}.sqlite`);
        db.updateProfile({ theme });
        db.createItem({ type: 'post', commentary: 'Untouched post' });
        const changed = db.createItem({ type: 'post', commentary: 'Old text' });
        db.updateItem(changed.id, { commentary: 'New <b>text</b>' });
        const page = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
        expect(page.html.match(/class="item-edited"/g)).toHaveLength(1);
        expect(page.html).toContain('New &lt;b&gt;text&lt;/b&gt;');
        expect(page.html).not.toContain('Old text');
        db.close();
      }
    });

    it('embeds interactive extras that run standalone', () => {
      const source = installPageEnhancements.toString();
      expect(source).not.toMatch(/<\/script/i);
      expect(typeof new Function(`return ${source}`)()).toBe('function');
    });

    it('embeds a template renderer that runs standalone', () => {
      const standalone = new Function(`return ${renderTemplatePage.toString()}`)();
      expect(typeof standalone).toBe('function');
      expect(renderTemplatePage.toString()).not.toMatch(/<\/script/i);
    });
  });
});

describe('Letting people know you added them (friend notices, mutual, "Added you")', () => {
  let tempRoot: string;
  const sites = new Map<string, { db: StudioDatabase; outDir: string }>();
  const fetched: string[] = [];

  const fetcher = async (url: string): Promise<unknown> => {
    fetched.push(url);
    const parsed = new URL(url);
    const site = sites.get(parsed.origin);
    if (!site) throw new Error(`HTTP 404 fetching ${url}`);
    const file = path.join(site.outDir, decodeURIComponent(parsed.pathname));
    if (!fs.existsSync(file)) throw new Error(`HTTP 404 fetching ${url}`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };

  const makeSite = (name: string) => {
    const siteUrl = `https://${name}.notice.test`;
    const dir = path.join(tempRoot, name);
    const db = new StudioDatabase(dir, `${name}.sqlite`);
    db.updateProfile({
      siteUrl,
      handle: `${name}.notice.test`,
      displayName: name,
      avatarUrl: 'media/profile/avatar-abc.jpg',
      publishSettings: { publishFriendsList: true },
    });
    const outDir = path.join(dir, 'public_html');
    sites.set(siteUrl, { db, outDir });
    return {
      db,
      siteUrl,
      outDir,
      rings: new RingService(db, fetcher),
      crawler: new RingCrawler(db, fetcher),
      publish: () => new StaticSiteGenerator(db).generateToDirectory(outDir),
    };
  };

  const tick = () => new Promise((r) => setTimeout(r, 5));
  const decodeLink = (link: string) =>
    JSON.parse(Buffer.from(decodeURIComponent(link.split('token=')[1]), 'base64url').toString('utf8'));
  const encode = (doc: unknown) => Buffer.from(JSON.stringify(doc)).toString('base64url');

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-notices-'));
    sites.clear();
    fetched.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const { db } of sites.values()) db.close();
    removeTempDir(tempRoot);
  });

  it('sends a signed "I added you" link that the recipient verifies, keeps and can add back', async () => {
    const ana = makeSite('ana');
    const ben = makeSite('ben');
    ana.db.addOrUpdateFriend({ siteUrl: ben.siteUrl, displayName: 'Ben' });
    ana.publish();

    const { link } = ana.rings.createFriendNotice(ben.siteUrl);
    expect(link).toMatch(/^webring:\/\/friend-notice\?token=/);
    expect(decodeLink(link).avatarUrl).toBe(`${ana.siteUrl}/media/profile/avatar-abc.jpg`);

    const review = await ben.rings.reviewFriendNotice(link);
    expect(review.state).toBe('new');
    expect(review.sender).toMatchObject({ siteUrl: ana.siteUrl, displayName: 'ana' });
    // Reviewing alone changes nothing
    expect(ben.db.getFriendNotices()).toHaveLength(0);

    const { notice } = await ben.rings.acceptFriendNotice(link);
    expect(notice).toMatchObject({ siteUrl: ana.siteUrl, source: 'link' });
    expect(ben.db.getFriendNotices().map((n) => n.siteUrl)).toEqual([ana.siteUrl]);
    // Never added automatically, and never published
    expect(ben.db.getFriends()).toHaveLength(0);
    ben.publish();
    const published = fs
      .readdirSync(path.join(ben.outDir, 'api'))
      .map((f) => fs.readFileSync(path.join(ben.outDir, 'api', f), 'utf8'))
      .join('\n');
    expect(published).not.toContain('ana.notice.test');

    // Adding them back clears the notice
    ben.db.addOrUpdateFriend({ siteUrl: ana.siteUrl, displayName: 'ana' });
    expect(ben.db.getFriendNotices()).toHaveLength(0);
    expect((await ben.rings.reviewFriendNotice(link)).state).toBe('already-friend');
  });

  it('rejects tampered, misdirected, expired, re-keyed and blocked senders', async () => {
    const ana = makeSite('ana');
    const ben = makeSite('ben');
    const cat = makeSite('cat');
    ana.publish();
    cat.publish();
    const { link } = ana.rings.createFriendNotice(ben.siteUrl);

    const tampered = { ...decodeLink(link), displayName: 'Impostor' };
    await expect(ben.rings.reviewFriendNotice(encode(tampered))).rejects.toThrow(/signature/);
    await expect(cat.rings.reviewFriendNotice(link)).rejects.toThrow(/not the active persona/);
    await expect(ben.rings.reviewFriendNotice('webring://friend-notice?token=garbage')).rejects.toThrow(/damaged/);
    // Claims to be Ana but signed by Cat's key
    const forged = cat.rings.createFriendNotice(ben.siteUrl).notice;
    await expect(
      ben.rings.reviewFriendNotice(encode({ ...forged, siteUrl: ana.siteUrl, did: decodeLink(link).did }))
    ).rejects.toThrow(/signature/);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31 * 24 * 60 * 60 * 1000);
    await expect(ben.rings.reviewFriendNotice(link)).rejects.toThrow(/expired/);
    vi.useRealTimers();

    // Ben pins Ana's key; then Ana's key "changes"
    expect((await ben.rings.reviewFriendNotice(link)).state).toBe('new');
    const didPath = path.join(ana.outDir, '.well-known', 'did.json');
    const didDoc = JSON.parse(fs.readFileSync(didPath, 'utf8'));
    const catDid = JSON.parse(fs.readFileSync(path.join(cat.outDir, '.well-known', 'did.json'), 'utf8'));
    didDoc.verificationMethod[0].publicKeyPem = catDid.verificationMethod[0].publicKeyPem;
    fs.writeFileSync(didPath, JSON.stringify(didDoc));
    await expect(ben.rings.reviewFriendNotice(link)).rejects.toThrow(/key changed/);

    const dan = makeSite('dan');
    dan.publish();
    const fromDan = dan.rings.createFriendNotice(ben.siteUrl).link;
    ben.db.setModeration(dan.siteUrl, 'block');
    const blocked = await ben.rings.acceptFriendNotice(fromDan);
    expect(blocked.review.state).toBe('blocked');
    expect(blocked.notice).toBeUndefined();
    expect(ben.db.getFriendNotices()).toHaveLength(0);
  });

  it('marks friends who list you back as mutual, from verified connections.json only', async () => {
    const ana = makeSite('ana');
    const ben = makeSite('ben');
    ben.db.addOrUpdateFriend({ siteUrl: ana.siteUrl, displayName: 'ana' });
    ana.publish();

    await ben.crawler.crawlFriendSite(ana.siteUrl);
    expect(ben.db.getMutualFriendUrls()).toEqual([]);

    // A private friend isn't published, so it isn't mutual
    const anaFriend = ana.db.addOrUpdateFriend({ siteUrl: ben.siteUrl, displayName: 'Ben' });
    ana.publish();
    await ben.crawler.crawlFriendSite(ana.siteUrl);
    expect(ben.db.getMutualFriendUrls()).toEqual([]);

    ana.db.setFriendVisibility(anaFriend.id, 'public');
    await tick();
    ana.publish();
    await ben.crawler.crawlFriendSite(ana.siteUrl);
    expect(ben.db.getMutualFriendUrls()).toEqual([ana.siteUrl]);
    // Never published by Ben
    ben.publish();
    expect(JSON.stringify(ben.db.buildSignedSiteBundle())).not.toMatch(/lists_?me/i);

    // A tampered (unverifiable) copy can't clear it...
    const connectionsPath = path.join(ana.outDir, 'api', 'connections.json');
    const good = fs.readFileSync(connectionsPath, 'utf8');
    const tampered = JSON.parse(good);
    tampered.friends = [];
    fs.writeFileSync(connectionsPath, JSON.stringify(tampered));
    await ben.crawler.crawlFriendSite(ana.siteUrl);
    expect(ben.db.getMutualFriendUrls()).toEqual([ana.siteUrl]);

    // ...but a verified one that drops Ben does
    ana.db.setFriendVisibility(anaFriend.id, 'private');
    await tick();
    ana.publish();
    await ben.crawler.crawlFriendSite(ana.siteUrl);
    expect(ben.db.getMutualFriendUrls()).toEqual([]);
  });

  it('finds ring members who list you, skipping friends, blocked sites and dismissed notices', async () => {
    const maya = makeSite('maya');
    const ben = makeSite('ben');
    const cat = makeSite('cat');
    const dan = makeSite('dan');
    const ring = maya.db.createHostedRing({ name: 'Garden Ring' });
    for (const s of [maya, ben, cat, dan]) s.publish();
    for (const s of [ben, cat, dan]) {
      const { requestLink } = await s.rings.requestToJoin(ring.hubUrl);
      await maya.rings.decideRequest(requestLink, 'approve');
    }
    await tick();
    maya.publish();
    for (const s of [ben, cat, dan]) {
      await s.rings.syncJoinedRings();
      s.publish();
    }

    // Cat and Dan list Ben publicly; Maya (the maintainer) does too
    cat.db.addOrUpdateFriend({ siteUrl: ben.siteUrl, displayName: 'Ben', visibility: 'public' });
    dan.db.addOrUpdateFriend({ siteUrl: ben.siteUrl, displayName: 'Ben', visibility: 'public' });
    maya.db.addOrUpdateFriend({ siteUrl: ben.siteUrl, displayName: 'Ben', visibility: 'public' });
    await tick();
    for (const s of [cat, dan, maya]) s.publish();

    ben.db.addOrUpdateFriend({ siteUrl: cat.siteUrl, displayName: 'cat' });
    ben.db.setModeration(dan.siteUrl, 'block');
    fetched.length = 0;
    await ben.rings.syncJoinedRings();
    const notices = ben.db.getFriendNotices();
    expect(notices.map((n) => n.siteUrl)).toEqual([maya.siteUrl]);
    expect(notices[0]).toMatchObject({ source: 'ring', ringName: 'Garden Ring', displayName: 'maya' });
    // Friends and blocked sites aren't even fetched
    expect(fetched.some((u) => u.startsWith(cat.siteUrl))).toBe(false);
    expect(fetched.some((u) => u.startsWith(dan.siteUrl))).toBe(false);

    ben.db.dismissFriendNotice(maya.siteUrl);
    await ben.rings.syncJoinedRings();
    expect(ben.db.getFriendNotices()).toHaveLength(0);
    // A new signed link brings a dismissed notice back
    const { link } = maya.rings.createFriendNotice(ben.siteUrl);
    await ben.rings.acceptFriendNotice(link);
    expect(ben.db.getFriendNotices().map((n) => n.source)).toEqual(['link']);

    // The maintainer sees members who list them while checking the ring
    cat.db.addOrUpdateFriend({ siteUrl: maya.siteUrl, displayName: 'maya', visibility: 'public' });
    await tick();
    cat.publish();
    await maya.rings.syncHostedRings();
    expect(maya.db.getFriendNotices().map((n) => n.siteUrl)).toEqual([cat.siteUrl]);
  });
});

describe('Sync at scale', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-scale-'));
  });

  afterEach(() => {
    vi.useRealTimers();
    removeTempDir(tempRoot);
  });

  const makePersona = (name: string) => {
    const db = new StudioDatabase(path.join(tempRoot, name), `${name}.sqlite`);
    db.updateProfile({ siteUrl: `https://${name}.ring.test`, displayName: name });
    return db;
  };

  /** Published friend sites served from disk, with a switch to take one offline. */
  const makeFriendSites = (names: string[]) => {
    const sites = names.map((name) => {
      const db = makePersona(name);
      db.createItem({ type: 'post', commentary: `Hello from ${name}` });
      const out = path.join(tempRoot, name, 'out');
      new StaticSiteGenerator(db).generateToDirectory(out);
      db.close();
      return { siteUrl: `https://${name}.ring.test`, out };
    });
    const offline = new Set<string>();
    const fetched: string[] = [];
    const fetcher = async (url: string): Promise<unknown> => {
      fetched.push(url);
      const site = sites.find((s) => url.startsWith(`${s.siteUrl}/`));
      if (!site || offline.has(site.siteUrl)) throw new Error(`offline: ${url}`);
      return JSON.parse(fs.readFileSync(path.join(site.out, new URL(url).pathname), 'utf8'));
    };
    return { sites, offline, fetched, fetcher };
  };

  it('syncs several friends at once, up to the limit, and reports them in friend order', async () => {
    const addPeers = (db: StudioDatabase) => {
      for (let i = 0; i < 20; i++) db.addOrUpdateFriend({ siteUrl: `https://peer${i}.ring.test`, displayName: `Peer ${i}` });
    };
    let inFlight = 0;
    let maxInFlight = 0;
    const fetcher = async (url: string): Promise<unknown> => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // Later friends answer sooner, so finishing order differs from friend order
      const index = Number(/peer(\d+)/.exec(url)?.[1] ?? 0);
      await new Promise((r) => setTimeout(r, 25 - index));
      inFlight--;
      throw new Error(`offline: ${url}`);
    };

    const db = makePersona('me');
    addPeers(db);
    const results = await new RingCrawler(db, fetcher).crawlAllFriends();
    expect(maxInFlight).toBe(SYNC_CONCURRENCY);
    expect(results.map((r) => r.siteUrl)).toEqual(db.getFriends().map((f) => normalizeSiteUrl(f.siteUrl)));
    expect(results.every((r) => !r.success && r.error?.startsWith('offline'))).toBe(true);
    db.close();

    // One at a time when asked
    const sequential = makePersona('me2');
    addPeers(sequential);
    maxInFlight = 0;
    await new RingCrawler(sequential, fetcher).crawlAllFriends({ concurrency: 1 });
    expect(maxInFlight).toBe(1);
    sequential.close();
  });

  it('does the feed-window clean-up once per Sync All and looks friends up one at a time', async () => {
    const { sites, fetcher } = makeFriendSites(['ann', 'ben', 'cat']);
    const db = makePersona('me');
    for (const site of sites) db.addOrUpdateFriend({ siteUrl: site.siteUrl, displayName: site.siteUrl });
    const prune = vi.spyOn(db, 'pruneFeedOutsideWindow');
    const listAll = vi.spyOn(db, 'getFriends');

    const results = await new RingCrawler(db, fetcher).crawlAllFriends();
    expect(results.every((r) => r.success)).toBe(true);
    expect(db.getNetworkFeed()).toHaveLength(3);
    expect(prune).toHaveBeenCalledTimes(1);
    expect(listAll).toHaveBeenCalledTimes(1); // the list to crawl; each crawl reads only its own friend

    // A single friend's sync still applies the window itself
    prune.mockClear();
    await new RingCrawler(db, fetcher).crawlFriendSite(sites[0].siteUrl);
    expect(prune).toHaveBeenCalledTimes(1);
    db.close();
  });

  it('backs off from unreachable friends in Sync All, but a single-friend sync always tries', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-11-01T10:00:00Z').getTime();
    vi.setSystemTime(start);
    const { sites, offline, fetched, fetcher } = makeFriendSites(['ann', 'gone']);
    const gone = sites[1].siteUrl;
    const db = makePersona('me');
    for (const site of sites) db.addOrUpdateFriend({ siteUrl: site.siteUrl, displayName: site.siteUrl });
    const crawler = new RingCrawler(db, fetcher);
    const resultFor = (results: CrawlSiteResult[]) => results.find((r) => r.siteUrl === gone)!;

    offline.add(gone);
    const first = resultFor(await crawler.crawlAllFriends());
    expect(first.success).toBe(false);
    expect(first.retryAfter).toBe(new Date(start + 15 * 60_000).toISOString());

    // Skipped (not fetched) until the retry time
    fetched.length = 0;
    const skipped = resultFor(await crawler.crawlAllFriends());
    expect(skipped).toMatchObject({ success: false, deferred: true, retryAfter: first.retryAfter });
    expect(fetched.some((u) => u.startsWith(gone))).toBe(false);

    // Each failure doubles the wait
    vi.setSystemTime(start + 16 * 60_000);
    const again = resultFor(await crawler.crawlAllFriends());
    expect(again.deferred).toBeUndefined();
    expect(again.retryAfter).toBe(new Date(start + 16 * 60_000 + 30 * 60_000).toISOString());

    // Syncing just that friend ignores the wait, and success clears it
    offline.delete(gone);
    const single = await crawler.crawlFriendSite(gone);
    expect(single.success).toBe(true);
    expect(single.retryAfter).toBeUndefined();
    const back = resultFor(await crawler.crawlAllFriends());
    expect(back.success).toBe(true);
    db.close();
  });
});

describe('One request per unchanged friend (manifest fingerprints)', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-fp-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  const DOCS = ['.well-known/did.json', 'api/manifest.json', 'api/profile.json', 'api/albums.json', 'api/items.json', 'api/connections.json'];

  /** Alice's persona, published to a local folder the way a deploy would. */
  const makeAlice = () => {
    const db = new StudioDatabase(path.join(tempRoot, 'alice'), 'alice.sqlite');
    db.updateProfile({ siteUrl: 'https://alice.ring.test', displayName: 'Alice' });
    db.createItem({ type: 'post', commentary: 'First post' });
    const out = path.join(tempRoot, 'alice', 'out');
    const publisher = new SitePublisher(new StaticSiteGenerator(db));
    const publish = async () => {
      await new Promise((r) => setTimeout(r, 5)); // a different "now" each time
      expect(publisher.publishToLocalDirectory(out).success).toBe(true);
    };
    const read = () => Object.fromEntries(DOCS.map((d) => [d, fs.readFileSync(path.join(out, d), 'utf8')]));
    return { db, out, publish, read };
  };

  /** Serves Alice's folder like a static host (content ETags, 304s) and logs what's requested. */
  const hostFor = (out: string) => {
    const requested: string[] = [];
    const overrides = new Map<string, string>();
    const conditional = async (url: string, validators: { etag: string; lastModified: string } | null) => {
      const rel = new URL(url).pathname.slice(1);
      requested.push(rel);
      const body = overrides.get(rel) ?? fs.readFileSync(path.join(out, rel), 'utf8');
      const etag = `"${crypto.createHash('sha1').update(body).digest('hex')}"`;
      if (validators?.etag === etag) return { notModified: true as const };
      return { json: JSON.parse(body), etag, lastModified: '' };
    };
    return { requested, overrides, conditional };
  };

  it('republishing unchanged content gives byte-identical files, and a new post changes only items and the manifest', async () => {
    const alice = makeAlice();
    await alice.publish();
    const first = alice.read();
    await alice.publish();
    expect(alice.read()).toEqual(first);

    alice.db.createItem({ type: 'post', commentary: 'Second post' });
    await alice.publish();
    const after = alice.read();
    const changed = DOCS.filter((d) => after[d] !== first[d]);
    expect(changed).toEqual(['api/manifest.json', 'api/items.json']);

    // The manifest lists each document's fingerprint, and its signature still verifies
    const manifest = JSON.parse(after['api/manifest.json']);
    const items = JSON.parse(after['api/items.json']);
    const did = JSON.parse(after['.well-known/did.json']);
    expect(manifest.documents.items.sha256).toBe(documentFingerprint(items));
    expect(manifest.documents.did.sha256).toBe(documentFingerprint(did));
    expect(verifyDocumentSignature(manifest, did.verificationMethod[0].publicKeyPem)).toBe(true);
    expect(verifyDocumentSignature(items, did.verificationMethod[0].publicKeyPem)).toBe(true);
    // The publish snapshot is when it went live, not when content last changed
    expect(alice.db.getProfile().publishSettings.lastPublishedAt! >= manifest.updatedAt).toBe(true);
    alice.db.close();
  });

  it('a friend with nothing new costs one request; after one new post, only the manifest and items.json', async () => {
    const alice = makeAlice();
    await alice.publish();
    const host = hostFor(alice.out);
    const bobDb = new StudioDatabase(path.join(tempRoot, 'bob'), 'bob.sqlite');
    bobDb.updateProfile({ siteUrl: 'https://bob.ring.test', displayName: 'Bob' });
    bobDb.addOrUpdateFriend({ siteUrl: 'https://alice.ring.test', displayName: 'Alice' });
    const crawler = new RingCrawler(bobDb, undefined, host.conditional);

    expect((await crawler.crawlFriendSite('https://alice.ring.test')).success).toBe(true);
    expect(host.requested).toHaveLength(6);

    host.requested.length = 0;
    const quiet = await crawler.crawlFriendSite('https://alice.ring.test');
    expect(quiet).toMatchObject({ success: true, verifiedSignature: true });
    expect(host.requested).toEqual(['api/manifest.json']);

    alice.db.createItem({ type: 'post', commentary: 'Fresh news' });
    await alice.publish();
    host.requested.length = 0;
    const fresh = await crawler.crawlFriendSite('https://alice.ring.test');
    expect(fresh).toMatchObject({ success: true, verifiedSignature: true });
    expect(host.requested).toEqual(['api/manifest.json', 'api/items.json']);
    expect(bobDb.getNetworkFeed().some((f) => f.commentary === 'Fresh news')).toBe(true);
    alice.db.close();
    bobDb.close();
  });

  it('uses a stale file the host still serves, but fetches it again next time', async () => {
    const alice = makeAlice();
    await alice.publish();
    const host = hostFor(alice.out);
    const bobDb = new StudioDatabase(path.join(tempRoot, 'bob'), 'bob.sqlite');
    bobDb.updateProfile({ siteUrl: 'https://bob.ring.test', displayName: 'Bob' });
    const crawler = new RingCrawler(bobDb, undefined, host.conditional);
    await crawler.crawlFriendSite('https://alice.ring.test');

    // Alice posts, but the host (a lagging CDN) still serves the old items.json
    const oldItems = alice.read()['api/items.json'];
    alice.db.createItem({ type: 'post', commentary: 'Stuck in a cache' });
    await alice.publish();
    host.overrides.set('api/items.json', oldItems);
    host.requested.length = 0;
    expect((await crawler.crawlFriendSite('https://alice.ring.test')).success).toBe(true);
    expect(host.requested).toEqual(['api/manifest.json', 'api/items.json']);
    expect(bobDb.getNetworkFeed().some((f) => f.commentary === 'Stuck in a cache')).toBe(false);

    // Its fingerprint didn't match the manifest, so the next sync asks again and gets the post
    host.overrides.clear();
    host.requested.length = 0;
    await crawler.crawlFriendSite('https://alice.ring.test');
    expect(host.requested).toEqual(['api/manifest.json', 'api/items.json']);
    expect(bobDb.getNetworkFeed().some((f) => f.commentary === 'Stuck in a cache')).toBe(true);
    alice.db.close();
    bobDb.close();
  });

  it('reports progress after every friend in Sync All', async () => {
    const db = new StudioDatabase(path.join(tempRoot, 'me'), 'me.sqlite');
    for (let i = 0; i < 5; i++) db.addOrUpdateFriend({ siteUrl: `https://peer${i}.ring.test`, displayName: `Peer ${i}` });
    const seen: Array<{ done: number; total: number }> = [];
    const offline = async (url: string): Promise<unknown> => {
      throw new Error(`offline: ${url}`);
    };
    await new RingCrawler(db, offline).crawlAllFriends({ onProgress: ({ done, total }) => seen.push({ done, total }) });
    expect(seen).toEqual([1, 2, 3, 4, 5].map((done) => ({ done, total: 5 })));
    db.close();
  });
});

describe('Fetching friends\' files over HTTP', () => {
  let server: http.Server;
  let base: string;
  let handler: http.RequestListener;
  let requests = 0;

  beforeEach(async () => {
    process.env.WEBRING_ALLOW_PRIVATE_PEERS = '1';
    requests = 0;
    server = http.createServer((req, res) => {
      requests++;
      handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(async () => {
    delete process.env.WEBRING_ALLOW_PRIVATE_PEERS;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('asks for compressed JSON and unpacks gzip and brotli', async () => {
    const doc = { hello: 'ring', items: Array.from({ length: 200 }, (_, i) => `post ${i}`) };
    handler = (req, res) => {
      const accepts = String(req.headers['accept-encoding'] || '');
      if (req.url === '/gz' && accepts.includes('gzip')) {
        res.writeHead(200, { 'Content-Encoding': 'gzip', ETag: '"gz"' }).end(zlib.gzipSync(JSON.stringify(doc)));
      } else if (req.url === '/br' && accepts.includes('br')) {
        res.writeHead(200, { 'Content-Encoding': 'br' }).end(zlib.brotliCompressSync(JSON.stringify(doc)));
      } else {
        res.writeHead(406).end();
      }
    };
    await expect(defaultJsonFetcher(`${base}/gz`)).resolves.toEqual(doc);
    await expect(defaultJsonFetcher(`${base}/br`)).resolves.toEqual(doc);
    await expect(defaultConditionalJsonFetcher(`${base}/gz`, null)).resolves.toMatchObject({ json: doc, etag: '"gz"' });
  });

  it('applies the size limit to the unpacked file, so a small compressed bomb is refused', async () => {
    const huge = JSON.stringify({ padding: '0'.repeat(6 * 1024 * 1024) });
    const packed = zlib.gzipSync(huge);
    expect(packed.length).toBeLessThan(100 * 1024);
    handler = (_req, res) => res.writeHead(200, { 'Content-Encoding': 'gzip' }).end(packed);
    await expect(defaultJsonFetcher(`${base}/bomb`)).rejects.toThrow(/safety limit/);
  });

  it('retries once when the connection is reset, then gives up', async () => {
    handler = (req, res) => {
      if (requests === 1) {
        req.socket.destroy();
        return;
      }
      res.writeHead(200).end('{"ok":true}');
    };
    await expect(defaultJsonFetcher(`${base}/flaky`)).resolves.toEqual({ ok: true });
    expect(requests).toBe(2);

    requests = 0;
    handler = (req) => req.socket.destroy();
    await expect(defaultJsonFetcher(`${base}/down`)).rejects.toThrow(/socket hang up|ECONNRESET/);
    expect(requests).toBe(2);
  });
});

describe('Album cards', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-album-cards-'));
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  it('stores album settings and a stable, unique slug', () => {
    const db = new StudioDatabase(dir, 'a.sqlite');
    db.updateProfile({ siteUrl: 'https://alice.ring.test', displayName: 'Alice' });
    const a = db.createAlbum({ title: 'Midjourney Images #1' });
    expect(a).toMatchObject({ slug: 'midjourney-images-1', pageUrl: 'albums/midjourney-images-1/', postToFeed: false, display: 'card' });
    const b = db.createAlbum({ title: 'Midjourney Images #1', postToFeed: true, display: 'expanded' });
    expect(b).toMatchObject({ slug: 'midjourney-images-1-2', postToFeed: true, display: 'expanded' });
    expect(db.createAlbum({ title: '🎨🎨' }).slug).toBe('album');
    expect(db.createAlbum({ title: '!!!' }).slug).toBe('album-2');
    const renamed = db.updateAlbum(a.id, { title: 'Renamed', postToFeed: true, display: 'expanded' });
    expect(renamed).toMatchObject({ slug: 'midjourney-images-1', postToFeed: true, display: 'expanded' });
    const albums = AlbumsDocumentSchema.parse(db.buildSignedSiteBundle({ publish: true }).albums);
    expect(albums.albums.find((x) => x.id === a.id)).toMatchObject({ slug: 'midjourney-images-1', postToFeed: true, display: 'expanded' });
  });

  it('migrates existing albums to posted cards with a slug', () => {
    const raw = new DatabaseSync(path.join(dir, 'a.sqlite'));
    raw.exec(`CREATE TABLE albums (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`);
    const ins = raw.prepare('INSERT INTO albums (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)');
    ins.run('album-old', 'Trip to Paris', '2024-01-01T00:00:00.000Z', '2024-01-01T00:00:00.000Z');
    ins.run('album-new', 'Trip to Paris', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z');
    raw.close();

    const db = new StudioDatabase(dir, 'a.sqlite');
    const albums = db.getAlbums();
    expect(albums.find((x) => x.id === 'album-old')).toMatchObject({ postToFeed: true, display: 'card', slug: 'trip-to-paris', pageUrl: 'albums/trip-to-paris/' });
    expect(albums.find((x) => x.id === 'album-new')).toMatchObject({ postToFeed: true, display: 'card', slug: 'trip-to-paris-2' });
  });

  it('reads albums without the new fields as posted cards', () => {
    expect(albumIsPosted({})).toBe(true);
    expect(albumIsPosted({ postToFeed: false })).toBe(false);
    expect(albumDisplay({})).toBe('card');
    expect(albumDisplay({ display: 'bogus' })).toBe('card');
    expect(AlbumItemSchema.parse({ id: 'x', canonicalUrl: 'u', title: 't', createdAt: 'c', updatedAt: 'c', display: 'bogus' }).display).toBeUndefined();
  });

  const makeAlbumSite = () => {
    const db = new StudioDatabase(dir, 'a.sqlite');
    db.updateProfile({ siteUrl: 'https://alice.ring.test/', displayName: 'Alice' });
    const album = db.createAlbum({ title: 'Trips', description: 'Summer **2026** <b>x</b>' });
    for (let n = 1; n <= 5; n++) db.addPhotoToAlbum({ albumId: album.id, url: `media/albums/trips/p${n}.jpg`, caption: `Photo ${n}` });
    return { db, album };
  };

  it('writes a shareable page for each album', async () => {
    const { db } = makeAlbumSite();
    db.createItem({ type: 'post', title: 'Unrelated post', commentary: 'x' });
    const out = path.join(dir, 'out');
    const result = new StaticSiteGenerator(db).generateToDirectory(out);
    expect(result.filesWritten).toContain('albums/trips/index.html');
    const page = fs.readFileSync(path.join(out, 'albums/trips/index.html'), 'utf8');
    expect(page).toContain('<base href="../../">');
    expect(page).toContain('<title>Trips · Alice</title>');
    expect(page).toContain('<meta property="og:title" content="Trips · Alice"');
    expect(page).toContain('<meta property="og:description" content="Summer 2026 &lt;b&gt;x&lt;/b&gt;"');
    expect(page).toContain('<meta property="og:image" content="https://alice.ring.test/media/albums/');
    expect(page).toContain('<meta property="og:url" content="https://alice.ring.test/albums/trips/"');
    expect(page).toContain('<meta name="twitter:card" content="summary_large_image"');
    const { html } = await renderPage(page);
    expect(html).toContain('Back to Alice');
    expect(html).toContain('5 photos');
    expect(html).toContain('Share album');
    expect(html.match(/data-photo-id=/g)!.length).toBe(5);
    expect(html).not.toContain('data-block=');
    // The embedded bundle carries just this album
    expect(page).not.toContain('Unrelated post');
    db.close();
  });

  it('removes an album page from the destination when the album is deleted', () => {
    const { db, album } = makeAlbumSite();
    const out = path.join(dir, 'dest');
    const publisher = new SitePublisher(new StaticSiteGenerator(db));
    expect(publisher.publishToLocalDirectory(out).success).toBe(true);
    expect(fs.existsSync(path.join(out, 'albums/trips/index.html'))).toBe(true);
    db.deleteAlbum(album.id);
    expect(publisher.publishToLocalDirectory(out).success).toBe(true);
    expect(fs.existsSync(path.join(out, 'albums/trips/index.html'))).toBe(false);
    db.close();
  });

  it('keeps the album page address when a photo opens and closes', () => {
    const urls: string[] = [];
    const listeners: Record<string, (ev: unknown) => void> = {};
    const dialog: Record<string, unknown> = {
      className: '', open: false, innerHTML: '', showModal() { this.open = true; }, close() { this.open = false; },
      addEventListener: (t: string, f: (ev: unknown) => void) => { listeners[t] = f; },
      setAttribute: () => undefined, querySelector: () => null, querySelectorAll: () => [],
    };
    const doc = {
      createElement: () => dialog,
      body: { appendChild: () => undefined },
      addEventListener: () => undefined,
    };
    const root = { querySelectorAll: () => [], addEventListener: () => undefined, querySelector: () => null };
    const loc = { pathname: '/albums/trips/', search: '?x=1', hash: '#photo-p1', protocol: 'https:', href: 'https://alice.ring.test/albums/trips/' };
    const run = new Function('document', 'history', 'location', 'window', 'HTMLDialogElement', `return ${installPageEnhancements.toString()}`);
    const install = run(doc, { replaceState: (_a: unknown, _b: unknown, url: string) => urls.push(url) }, loc, { addEventListener: () => undefined }, class {});
    const esc = (v: unknown) => String(v);
    install({ root, profile: {}, albums: [{ id: 'a', title: 'Trips', photos: [{ id: 'p1', url: 'u', caption: 'c' }] }], items: [], esc, safeUrl: esc, buildDeepLink: () => '#', renderItem: () => '' });
    expect(urls).toEqual(['/albums/trips/?x=1#photo-p1']); // opened from the address
    loc.hash = '';
    listeners.close({});
    expect(urls).toEqual(['/albums/trips/?x=1#photo-p1', '/albums/trips/?x=1']);
  });

  it('offers full screen in the photo viewer and stays full screen while browsing', () => {
    const listeners: Record<string, (ev: unknown) => void> = {};
    const docListeners: Record<string, () => void> = {};
    const lightbox = { innerHTML: '', requestFullscreen: async () => { doc.fullscreenElement = lightbox; } };
    const dialog: Record<string, unknown> = {
      className: '', open: false, innerHTML: '', showModal() { this.open = true; }, close() { this.open = false; },
      addEventListener: (t: string, f: (ev: unknown) => void) => { listeners[t] = f; },
      setAttribute: () => undefined, querySelectorAll: () => [],
      querySelector: (sel: string) => (sel === '.wr-lightbox' ? lightbox : null),
      contains: (el: unknown) => el === lightbox,
    };
    const doc: Record<string, unknown> = {
      fullscreenEnabled: true,
      fullscreenElement: null,
      exitFullscreen: async () => { doc.fullscreenElement = null; },
      createElement: () => dialog,
      body: { appendChild: () => undefined },
      addEventListener: (t: string, f: () => void) => { docListeners[t] = f; },
    };
    const root = { querySelectorAll: () => [], addEventListener: () => undefined, querySelector: () => null };
    const loc = { pathname: '/albums/trips/', search: '', hash: '#photo-p1', protocol: 'https:', href: 'https://alice.ring.test/albums/trips/' };
    const run = new Function('document', 'history', 'location', 'window', 'HTMLDialogElement', `return ${installPageEnhancements.toString()}`);
    const install = run(doc, { replaceState: () => undefined }, loc, { addEventListener: () => undefined }, class {});
    const esc = (v: unknown) => String(v);
    const photos = [{ id: 'p1', url: 'media/p1.jpg', caption: 'One' }, { id: 'p2', url: 'media/p2.jpg', caption: 'Two' }];
    install({ root, profile: {}, albums: [{ id: 'a', title: 'Trips', photos }], items: [], esc, safeUrl: esc, buildDeepLink: () => '#', renderItem: () => '' });
    const opened = String(dialog.innerHTML);
    expect(opened).toContain('data-wr="fullscreen" aria-label="Full screen"');
    expect(opened).toContain('>Open full size</a>');
    expect(opened).not.toContain('Open original');
    const click = (action: string) =>
      listeners.click({ target: { closest: (sel: string) => (sel === '[data-wr]' ? { getAttribute: () => action } : null) } });
    click('fullscreen');
    expect(doc.fullscreenElement).toBe(lightbox);
    // Next swaps the photo inside the full-screen lightbox instead of replacing it
    click('next');
    expect(lightbox.innerHTML).toContain('media/p2.jpg');
    expect(lightbox.innerHTML).toContain('aria-label="Exit full screen"');
    expect(dialog.innerHTML).toBe(opened);
    click('fullscreen');
    expect(doc.fullscreenElement).toBeNull();
  });

  it('leaves out the full screen button where the browser has no element full screen', () => {
    const dialog: Record<string, unknown> = {
      className: '', open: false, innerHTML: '', showModal() { this.open = true; }, close() { this.open = false; },
      addEventListener: () => undefined, setAttribute: () => undefined, querySelector: () => null, querySelectorAll: () => [],
    };
    const doc = { createElement: () => dialog, body: { appendChild: () => undefined }, addEventListener: () => undefined };
    const root = { querySelectorAll: () => [], addEventListener: () => undefined, querySelector: () => null };
    const loc = { pathname: '/', search: '', hash: '#photo-p1', protocol: 'https:', href: 'https://alice.ring.test/' };
    const run = new Function('document', 'history', 'location', 'window', 'HTMLDialogElement', `return ${installPageEnhancements.toString()}`);
    const install = run(doc, { replaceState: () => undefined }, loc, { addEventListener: () => undefined }, class {});
    const esc = (v: unknown) => String(v);
    install({ root, profile: {}, albums: [{ id: 'a', title: 'Trips', photos: [{ id: 'p1', url: 'u', caption: 'c' }] }], items: [], esc, safeUrl: esc, buildDeepLink: () => '#', renderItem: () => '' });
    expect(String(dialog.innerHTML)).toContain('Open full size');
    expect(String(dialog.innerHTML)).not.toContain('data-wr="fullscreen"');
  });

  it('writes a page for an empty album, without a link preview image', async () => {
    const db = new StudioDatabase(dir, 'a.sqlite');
    db.updateProfile({ siteUrl: 'https://alice.ring.test/', displayName: 'Alice' });
    db.createAlbum({ title: 'Empty' });
    const out = path.join(dir, 'out');
    expect(new StaticSiteGenerator(db).generateToDirectory(out).filesWritten).toContain('albums/empty/index.html');
    const page = fs.readFileSync(path.join(out, 'albums/empty/index.html'), 'utf8');
    expect(page).toContain('<meta property="og:title" content="Empty · Alice"');
    expect(page).not.toContain('og:image');
    const { html } = await renderPage(page);
    expect(html).toContain('0 photos');
    expect(html).toContain('No photos yet.');
    expect(html).not.toContain('data-photo-id=');
    db.close();
  });

  it('says an album is no longer available when the live albums.json no longer has it', async () => {
    const { db, album } = makeAlbumSite();
    const bundle = db.buildSignedSiteBundle({ publish: true });
    const page = new StaticSiteGenerator(db).buildStandaloneProfileHtml(bundle, { albumId: album.id });
    // A deleted album's page left on the host: the newer albums.json has no such album
    const later = new Date(Date.parse(bundle.albums.updatedAt) + 60000).toISOString();
    const { html } = await renderPage(page, { files: { './api/albums.json': { ...bundle.albums, albums: [], updatedAt: later } } });
    expect(html).toContain('This album is no longer available.');
    expect(html).toContain('Back to Alice');
    expect(html).not.toContain('data-photo-id=');
    db.close();
  });

  it('reads a postToFeed that is not a boolean as posted, without rejecting the document', () => {
    const { db } = makeAlbumSite();
    const doc = JSON.parse(JSON.stringify(db.buildSignedSiteBundle().albums));
    doc.albums[0].postToFeed = 1;
    doc.albums[0].display = 7;
    const parsed = AlbumsDocumentSchema.parse(doc);
    expect(parsed.albums).toHaveLength(1);
    expect(parsed.albums[0].postToFeed).toBeUndefined();
    expect(parsed.albums[0].display).toBeUndefined();
    expect(albumIsPosted(parsed.albums[0])).toBe(true);
    expect(albumDisplay(parsed.albums[0])).toBe('card');
    db.close();
  });

  it('keeps postToFeed and display when only the title or cover changes', () => {
    const { db, album } = makeAlbumSite();
    db.updateAlbum(album.id, { postToFeed: true, display: 'expanded' });
    expect(db.updateAlbum(album.id, { title: 'Renamed' })).toMatchObject({ title: 'Renamed', postToFeed: true, display: 'expanded' });
    // Set as cover sends only the cover
    const cover = db.getAlbums().find((a) => a.id === album.id)!.photos[1].url;
    expect(db.updateAlbum(album.id, { coverUrl: cover })).toMatchObject({ coverUrl: cover, postToFeed: true, display: 'expanded' });
    const hidden = db.createAlbum({ title: 'Hidden' });
    expect(db.updateAlbum(hidden.id, { title: 'Still hidden' })).toMatchObject({ postToFeed: false, display: 'card' });
    expect(db.updateAlbum(hidden.id, { coverUrl: cover })).toMatchObject({ postToFeed: false, display: 'card' });
    db.close();
  });

  it('puts id="photos" on the first Photos section only, where friends\' Albums links land', async () => {
    const { db } = makeAlbumSite();
    db.createItem({ type: 'post', title: 'Hello', commentary: '' });
    db.updateProfile({
      layout: [
        { id: 'items', type: 'items', visible: true, options: { kinds: [] } },
        { id: 'albums-1', type: 'albums', visible: true, options: { style: 'grid' } },
        { id: 'albums-2', type: 'albums', visible: true, options: { style: 'grid' } },
      ],
    });
    const { html } = await renderPage(new StaticSiteGenerator(db).buildStandaloneProfileHtml(db.buildSignedSiteBundle()));
    expect(html.match(/id="photos"/g)).toHaveLength(1);
    expect(html).toMatch(/<section class="mb-12" id="photos" data-block="albums">/);
    expect(html.indexOf('data-block="items"')).toBeLessThan(html.indexOf('id="photos"'));
    db.close();
  });
});

describe('Album feed cards (syncing friends)', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-album-sync-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  const DAY = 86400000;
  const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
  const raw = (db: StudioDatabase) => (db as unknown as { db: DatabaseSync }).db;
  const makeSite = (name: string) => {
    const dir = path.join(tempRoot, name);
    const db = new StudioDatabase(dir, `${name}.sqlite`);
    const siteUrl = `https://${name}.ring.test`;
    db.updateProfile({ siteUrl, handle: `${name}.ring.test`, displayName: name });
    const outDir = path.join(dir, 'public_html');
    const publish = () => new StaticSiteGenerator(db).generateToDirectory(outDir);
    return { db, dir, siteUrl, outDir, publish };
  };
  /** Adds photos dated `days` days ago (one minute apart, in album order). */
  const addPhotos = (db: StudioDatabase, albumId: string, names: string[], days: number) =>
    names.map((n, i) => {
      const photo = db.addPhotoToAlbum({ albumId, url: `media/${n}.jpg`, thumbUrl: `media/${n}-t.jpg`, caption: n });
      const createdAt = new Date(Date.now() - days * DAY + i * 60000).toISOString();
      raw(db).prepare('UPDATE photos SET created_at = ? WHERE id = ?').run(createdAt, photo.id);
      return { ...photo, createdAt };
    });
  const crawl = (alice: ReturnType<typeof makeSite>, carol: ReturnType<typeof makeSite>) =>
    new RingCrawler(alice.db).crawlFriendSite(carol.siteUrl, carol.outDir);
  const albumCard = (db: StudioDatabase) => db.getNetworkFeed().find((e) => e.entryType === 'album');

  it('shows a friend album as one feed card and keeps its photos for the album view', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    try {
      const album = carol.db.createAlbum({ title: 'Trips', description: 'Summer', postToFeed: true });
      const photos = addPhotos(carol.db, album.id, ['p0', 'p1', 'p2'], 3);
      carol.publish();
      const res = await crawl(alice, carol);
      expect(res.verifiedSignature).toBe(true);

      const feed = alice.db.getNetworkFeed();
      expect(feed.filter((e) => e.entryType === 'photo')).toHaveLength(0);
      const card = feed.find((e) => e.entryType === 'album')!;
      expect(card).toMatchObject({
        title: 'Trips',
        commentary: 'Summer',
        canonicalUrl: album.canonicalUrl,
        photoCount: 3,
        newCount: 0,
        targetUrl: 'https://carol.ring.test/albums/trips/',
        mediaUrl: 'https://carol.ring.test/media/p0-t.jpg',
        createdAt: photos[2].createdAt,
        verifiedSignature: true,
      });
      expect(card.peekUrls).toEqual(['p0', 'p1', 'p2'].map((n) => `https://carol.ring.test/media/${n}-t.jpg`));
      const albumPhotos = alice.db.getFeedAlbumPhotos(card.canonicalUrl);
      expect(albumPhotos).toHaveLength(3);
      expect(albumPhotos.map((p) => p.canonicalUrl)).toEqual(photos.map((p) => p.canonicalUrl));
      expect(albumPhotos.every((p) => p.entryType === 'photo' && p.albumUrl === album.canonicalUrl && p.verifiedSignature)).toBe(true);
      // Album cards and their photos can both be saved
      expect(alice.db.saveFeedEntry(card.canonicalUrl).entryType).toBe('album');
      expect(alice.db.saveFeedEntry(photos[0].canonicalUrl).entryType).toBe('photo');
    } finally {
      alice.db.close();
      carol.db.close();
    }
  });

  it('counts photos added later as new and clears the count when opened', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    try {
      const album = carol.db.createAlbum({ title: 'Trips', postToFeed: true });
      addPhotos(carol.db, album.id, ['p0', 'p1', 'p2'], 3);
      carol.publish();
      await crawl(alice, carol);
      expect(albumCard(alice.db)?.newCount).toBe(0);

      const added = addPhotos(carol.db, album.id, ['n0', 'n1'], 1);
      carol.publish();
      await crawl(alice, carol);
      const card = albumCard(alice.db)!;
      expect(card).toMatchObject({ newCount: 2, photoCount: 5, createdAt: added[1].createdAt });
      expect(card.peekUrls![0]).toBe('https://carol.ring.test/media/n1-t.jpg');
      expect(card.peekUrls).toHaveLength(3);
      expect(alice.db.getFeedAlbumPhotos(album.canonicalUrl)).toHaveLength(5);

      // Reprocessing the same document adds nothing
      alice.db.clearFetchCache();
      await crawl(alice, carol);
      expect(albumCard(alice.db)?.newCount).toBe(2);

      alice.db.markFeedAlbumSeen(album.canonicalUrl);
      expect(albumCard(alice.db)?.newCount).toBe(0);
      await crawl(alice, carol);
      expect(albumCard(alice.db)?.newCount).toBe(0);
    } finally {
      alice.db.close();
      carol.db.close();
    }
  });

  it('leaves unposted albums out of the feed, and removes one that is unposted later, only on a verified sync', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    try {
      const hidden = carol.db.createAlbum({ title: 'Private-ish' });
      addPhotos(carol.db, hidden.id, ['h0', 'h1'], 2);
      carol.publish();
      await crawl(alice, carol);
      expect(alice.db.getNetworkFeed()).toHaveLength(0);
      expect(alice.db.getFeedAlbumPhotos(hidden.canonicalUrl)).toHaveLength(0);

      const posted = carol.db.createAlbum({ title: 'Trips', postToFeed: true });
      const photos = addPhotos(carol.db, posted.id, ['p0', 'p1'], 2);
      carol.publish();
      await crawl(alice, carol);
      expect(albumCard(alice.db)?.canonicalUrl).toBe(posted.canonicalUrl);
      expect(alice.db.getFeedAlbumPhotos(posted.canonicalUrl)).toHaveLength(2);
      expect(alice.db.getFeedAlbumPhotos(hidden.canonicalUrl)).toHaveLength(0);
      alice.db.saveFeedEntry(photos[0].canonicalUrl, 'keep');

      carol.db.updateAlbum(posted.id, { postToFeed: false });
      carol.publish();
      const albumsPath = path.join(carol.outDir, 'api/albums.json');
      const original = fs.readFileSync(albumsPath, 'utf8');
      const tampered = JSON.parse(original);
      tampered.albums[0].description = 'tampered';
      fs.writeFileSync(albumsPath, JSON.stringify(tampered));
      const tamperedRes = await crawl(alice, carol);
      expect(tamperedRes.entriesPruned).toBe(0);
      expect(albumCard(alice.db)?.canonicalUrl).toBe(posted.canonicalUrl);
      expect(alice.db.getFeedAlbumPhotos(posted.canonicalUrl)).toHaveLength(2);

      fs.writeFileSync(albumsPath, original);
      const res = await crawl(alice, carol);
      expect(res.entriesPruned).toBe(3);
      expect(albumCard(alice.db)).toBeUndefined();
      expect(alice.db.getFeedAlbumPhotos(posted.canonicalUrl)).toHaveLength(0);
      expect(alice.db.getSavedPosts()).toMatchObject([{ canonicalUrl: photos[0].canonicalUrl, note: 'keep' }]);
    } finally {
      alice.db.close();
      carol.db.close();
    }
  });

  it('treats albums from older Studios (no settings) as posted cards', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    try {
      const album = carol.db.createAlbum({ title: 'Old style' });
      addPhotos(carol.db, album.id, ['p0', 'p1'], 2);
      carol.publish();
      const albumsPath = path.join(carol.outDir, 'api/albums.json');
      const { proof: _proof, ...doc } = JSON.parse(fs.readFileSync(albumsPath, 'utf8'));
      for (const a of doc.albums) {
        delete a.postToFeed;
        delete a.display;
        delete a.slug;
        delete a.pageUrl;
      }
      republishDocument(carol.outDir, 'api/albums.json', 'albums', doc, carol.siteUrl, carol.db.getKeys().privateKeyPem);

      const res = await crawl(alice, carol);
      expect(res.verifiedSignature).toBe(true);
      expect(albumCard(alice.db)).toMatchObject({
        canonicalUrl: album.canonicalUrl,
        title: 'Old style',
        photoCount: 2,
        newCount: 0,
        targetUrl: 'https://carol.ring.test',
      });
      expect(alice.db.getFeedAlbumPhotos(album.canonicalUrl)).toHaveLength(2);
    } finally {
      alice.db.close();
      carol.db.close();
    }
  });

  it('keeps every photo of a recently updated album inside the feed window', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    try {
      expect(alice.db.getFeedRetentionDays()).toBe(90);
      const album = carol.db.createAlbum({ title: 'Long trip', postToFeed: true });
      addPhotos(carol.db, album.id, ['o0', 'o1', 'o2'], 200);
      const fresh = addPhotos(carol.db, album.id, ['new'], 1);
      const stale = carol.db.createAlbum({ title: 'Ancient', postToFeed: true });
      addPhotos(carol.db, stale.id, ['a0'], 200);
      carol.publish();
      await crawl(alice, carol);

      const cards = alice.db.getNetworkFeed().filter((e) => e.entryType === 'album');
      expect(cards.map((c) => c.canonicalUrl)).toEqual([album.canonicalUrl]);
      expect(cards[0].createdAt).toBe(fresh[0].createdAt);
      expect(alice.db.getFeedAlbumPhotos(album.canonicalUrl)).toHaveLength(4);
      expect(alice.db.getFeedAlbumPhotos(stale.canonicalUrl)).toHaveLength(0);
      alice.db.pruneFeedOutsideWindow();
      expect(alice.db.getFeedAlbumPhotos(album.canonicalUrl)).toHaveLength(4);

      // Once the album itself is outside the window, its photos go too
      expect(alice.db.pruneFeedOutsideWindow(Date.now() + 100 * DAY)).toBe(5);
      expect(alice.db.getFeedAlbumPhotos(album.canonicalUrl)).toHaveLength(0);
    } finally {
      alice.db.close();
      carol.db.close();
    }
  });

  it('rejects an album whose address is on another site, keeping the real owner\'s card', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    const mallory = makeSite('mallory');
    try {
      const album = carol.db.createAlbum({ title: 'Trips', postToFeed: true });
      addPhotos(carol.db, album.id, ['p0', 'p1'], 2);
      carol.publish();
      await crawl(alice, carol);
      const before = albumCard(alice.db)!;
      expect(before.friendSiteUrl).toBe(carol.siteUrl);

      // Mallory publishes a validly signed albums.json claiming Carol's album address
      const fake = mallory.db.createAlbum({ title: 'Spoofed', postToFeed: true });
      addPhotos(mallory.db, fake.id, ['m0', 'm1'], 1);
      mallory.publish();
      const albumsPath = path.join(mallory.outDir, 'api/albums.json');
      const { proof: _proof, ...doc } = JSON.parse(fs.readFileSync(albumsPath, 'utf8'));
      doc.albums[0].canonicalUrl = album.canonicalUrl;
      republishDocument(mallory.outDir, 'api/albums.json', 'albums', doc, mallory.siteUrl, mallory.db.getKeys().privateKeyPem);

      const res = await crawl(alice, mallory);
      expect(res.verifiedSignature).toBe(true);
      expect(res.entriesRejected).toBe(1);
      const feed = alice.db.getNetworkFeed();
      expect(feed.filter((e) => e.friendSiteUrl === mallory.siteUrl)).toHaveLength(0);
      expect(albumCard(alice.db)).toEqual(before);
      // Neither the album nor its photos were stored
      const rows = raw(alice.db).prepare('SELECT COUNT(*) AS n FROM network_feed WHERE friend_site_url = ?').get(mallory.siteUrl) as { n: number };
      expect(rows.n).toBe(0);
      expect(alice.db.getFeedAlbumPhotos(album.canonicalUrl).map((p) => p.friendSiteUrl)).toEqual([carol.siteUrl, carol.siteUrl]);
    } finally {
      alice.db.close();
      carol.db.close();
      mallory.db.close();
    }
  });

  it('links an album card to the friend\'s site when its page address is on another site', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    try {
      const album = carol.db.createAlbum({ title: 'Trips', postToFeed: true });
      addPhotos(carol.db, album.id, ['p0'], 1);
      carol.publish();
      const albumsPath = path.join(carol.outDir, 'api/albums.json');
      const { proof: _proof, ...doc } = JSON.parse(fs.readFileSync(albumsPath, 'utf8'));
      doc.albums[0].pageUrl = 'https://evil.example/phish/';
      republishDocument(carol.outDir, 'api/albums.json', 'albums', doc, carol.siteUrl, carol.db.getKeys().privateKeyPem);

      const res = await crawl(alice, carol);
      expect(res.verifiedSignature).toBe(true);
      expect(albumCard(alice.db)).toMatchObject({ canonicalUrl: album.canonicalUrl, targetUrl: carol.siteUrl });
    } finally {
      alice.db.close();
      carol.db.close();
    }
  });

  it('upgrades per-photo feed rows to album cards on the first sync without new badges', async () => {
    const alice = makeSite('alice');
    const carol = makeSite('carol');
    const album = carol.db.createAlbum({ title: 'Trips', postToFeed: true });
    const photos = addPhotos(carol.db, album.id, ['p0', 'p1'], 2);
    carol.publish();
    for (const p of photos) {
      alice.db.upsertNetworkFeedEntry({
        friendSiteUrl: carol.siteUrl, friendName: 'carol', friendAvatarUrl: '', friendDid: '', entryType: 'photo', title: p.caption,
        canonicalUrl: p.canonicalUrl, targetUrl: '', commentary: '', mediaUrl: '', tags: [], createdAt: p.createdAt, verifiedSignature: true,
      });
    }
    alice.db.setFetchValidators(`${carol.siteUrl}/api/albums.json`, carol.siteUrl, { etag: '"v1"' });
    alice.db.close();

    // A database from before album cards: network_feed without the new columns
    const old = new DatabaseSync(path.join(alice.dir, 'alice.sqlite'));
    old.exec('DROP INDEX IF EXISTS idx_network_feed_album');
    for (const column of ['album_url', 'photo_count', 'new_count', 'peek_json']) {
      old.exec(`ALTER TABLE network_feed DROP COLUMN ${column}`);
    }
    old.close();

    const reopened = { ...alice, db: new StudioDatabase(alice.dir, 'alice.sqlite') };
    try {
      expect(reopened.db.getFetchValidators(`${carol.siteUrl}/api/albums.json`)).toBeNull();
      await crawl(reopened, carol);
      const feed = reopened.db.getNetworkFeed();
      expect(feed.filter((e) => e.entryType === 'photo')).toHaveLength(0);
      expect(feed.find((e) => e.entryType === 'album')).toMatchObject({ canonicalUrl: album.canonicalUrl, newCount: 0, photoCount: 2 });
      expect(reopened.db.getFeedAlbumPhotos(album.canonicalUrl)).toHaveLength(2);
    } finally {
      reopened.db.close();
      carol.db.close();
    }
  });
});

describe('Published page freshness and the Studio preview', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-fresh-'));
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  const makeSite = () => {
    const db = new StudioDatabase(dir, 'a.sqlite');
    db.updateProfile({ siteUrl: 'https://alice.ring.test/', displayName: 'Alice' });
    db.createItem({ type: 'post', title: 'Embedded post', commentary: '' });
    const bundle = db.buildSignedSiteBundle({ publish: true });
    return { db, bundle, html: new StaticSiteGenerator(db).buildStandaloneProfileHtml(bundle) };
  };
  const shifted = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
  const withTitle = (items: { items: Array<{ title: string }> }, title: string) => ({
    ...items,
    items: items.items.map((item) => ({ ...item, title })),
  });

  it('keeps the embedded copy when a fetched file is older, and uses a newer one', async () => {
    const { db, bundle, html } = makeSite();
    const older = { ...withTitle(bundle.items, 'Cached post'), updatedAt: shifted(bundle.items.updatedAt, -60000) };
    const stale = await renderPage(html, { files: { './api/items.json': older } });
    expect(stale.html).toContain('Embedded post');
    expect(stale.html).not.toContain('Cached post');

    const newer = { ...withTitle(bundle.items, 'Fresh post'), updatedAt: shifted(bundle.items.updatedAt, 60000) };
    const fresh = await renderPage(html, { files: { './api/items.json': newer } });
    expect(fresh.html).toContain('Fresh post');
    expect(fresh.html).not.toContain('Embedded post');

    // A file the host doesn't have falls back to the embedded copy
    expect((await renderPage(html, { files: {} })).html).toContain('Embedded post');
    db.close();
  });

  it('uses a fetched file without updatedAt when the embedded copy has none (like did.json)', async () => {
    const { db, bundle } = makeSite();
    const { updatedAt: _u, ...undatedItems } = bundle.items;
    const html = new StaticSiteGenerator(db).buildStandaloneProfileHtml({ ...bundle, items: undatedItems as typeof bundle.items });
    const { updatedAt: _f, ...fetched } = withTitle(bundle.items, 'Live post') as typeof bundle.items;
    const page = await renderPage(html, { files: { './api/items.json': fetched } });
    expect(page.html).toContain('Live post');
    expect(page.html).not.toContain('Embedded post');
    // The embedded copy has a date and the fetched one doesn't: the embedded copy wins
    const dated = new StaticSiteGenerator(db).buildStandaloneProfileHtml(bundle);
    expect((await renderPage(dated, { files: { './api/items.json': fetched } })).html).toContain('Embedded post');
    db.close();
  });

  it('sends album links in the preview to Studio, and leaves the published page\'s links alone', () => {
    const { db } = makeSite();
    const album = db.createAlbum({ title: 'Trips', postToFeed: true });
    const generator = new StaticSiteGenerator(db);
    const bundle = db.buildSignedSiteBundle();
    const preview = generator.buildStandaloneProfileHtml(bundle, { preview: true });
    const published = generator.buildStandaloneProfileHtml(bundle);
    expect(preview).toContain('webring-preview-album');
    expect(published).not.toContain('webring-preview-album');

    const bridge = [...preview.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((code) => code.includes('webring-preview-album'))!;
    let onClick: (ev: unknown) => void = () => undefined;
    const messages: unknown[] = [];
    vm.runInNewContext(bridge, {
      document: { addEventListener: (_type: string, fn: (ev: unknown) => void) => { onClick = fn; } },
      parent: { postMessage: (message: unknown) => messages.push(message) },
    });
    const click = (attrs: Record<string, string>, resolved = '') => {
      const anchor = {
        href: resolved,
        getAttribute: (name: string) => attrs[name] ?? null,
        hasAttribute: (name: string) => name in attrs,
        closest: (selector: string) => (selector === 'a[href]' ? anchor : null),
      };
      let prevented = false;
      onClick({ target: anchor, preventDefault: () => { prevented = true; }, stopPropagation: () => undefined });
      return prevented;
    };

    // An album card (data-album-link) and an "Open album" link (by its address)
    expect(click({ href: 'albums/trips/', 'data-album-link': album.id }, 'studio-media://local/albums/trips/')).toBe(true);
    expect(click({ href: 'albums/trips/' }, 'studio-media://local/albums/trips/')).toBe(true);
    expect(messages).toEqual([
      { type: 'webring-preview-album', href: 'albums/trips/', albumId: album.id, slug: 'trips' },
      { type: 'webring-preview-album', href: 'albums/trips/', albumId: '', slug: 'trips' },
    ]);
    // Other links behave as before
    expect(click({ href: 'https://example.com/' }, 'https://example.com/')).toBe(true);
    expect(messages[2]).toEqual({ type: 'webring-preview-open', href: 'https://example.com/' });
    expect(click({ href: '#photos', 'data-album-link': album.id })).toBe(false);
    expect(messages).toHaveLength(3);
    db.close();
  });
});

describe('Editing friend details', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-friend-edit-'));
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  it('updates a friend in place, allows clearing optional fields, and cleans up old feed data when siteUrl changes', async () => {
    const manager = new PersonaManager(dir);
    const mcpServer = new WebringMcpServer(manager, dir);
    const db = manager.getActiveContext().db;

    const devon = db.addOrUpdateFriend({
      siteUrl: 'https://devon.ring.test',
      displayName: 'Devon K.',
      avatarUrl: 'https://devon.ring.test/avatar.png',
      bio: 'Synth builder',
      relationship: ['friend', 'met'],
      visibility: 'private',
    });
    const sam = db.addOrUpdateFriend({
      siteUrl: 'https://sam.ring.test',
      displayName: 'Sam Okafor',
    });

    // Seed a crawled feed entry for Devon's original URL
    db.upsertNetworkFeedEntry({
      friendSiteUrl: 'https://devon.ring.test',
      friendName: 'Devon K.',
      friendAvatarUrl: '',
      friendDid: 'did:web:devon.ring.test',
      entryType: 'post',
      title: 'Old post',
      canonicalUrl: 'https://devon.ring.test/api/items.json#item-1',
      targetUrl: 'https://devon.ring.test/api/items.json#item-1',
      commentary: 'Hello from old domain',
      mediaUrl: '',
      tags: [],
      createdAt: new Date().toISOString(),
      verifiedSignature: true,
    });

    // 1. Edit metadata in place (including clearing avatarUrl and bio)
    const edited = db.updateFriend(devon.id, {
      displayName: 'Devon Kass',
      handle: 'devon.kass',
      avatarUrl: '',
      bio: '',
      relationship: ['friend', 'colleague'],
      visibility: 'public',
    });
    expect(edited.id).toBe(devon.id);
    expect(edited.addedAt).toBe(devon.addedAt);
    expect(edited.displayName).toBe('Devon Kass');
    expect(edited.handle).toBe('devon.kass');
    expect(edited.avatarUrl).toBe('');
    expect(edited.bio).toBe('');
    expect(edited.relationship).toEqual(['friend', 'colleague']);
    expect(edited.visibility).toBe('public');
    expect(db.getNetworkFeed()).toHaveLength(1);

    // 2. Reject changing siteUrl to another existing friend's URL
    expect(() =>
      db.updateFriend(devon.id, { siteUrl: 'https://sam.ring.test/' })
    ).toThrow(/already uses https:\/\/sam\.ring\.test/);
    expect(sam.siteUrl).toBe('https://sam.ring.test');

    // 3. Change siteUrl via MCP tool: updates DID and cleans up old URL's feed entries
    const mcpRes = await mcpServer.executeToolCall('webring_update_friend', {
      friendId: devon.id,
      siteUrl: 'https://devon-new.ring.test/',
      bio: 'Moved to a new domain',
    });
    expect(mcpRes.isError).toBeUndefined();
    const moved = db.getFriends().find((f) => f.id === devon.id)!;
    expect(moved.siteUrl).toBe('https://devon-new.ring.test');
    expect(moved.did).toBe('did:web:devon-new.ring.test');
    expect(moved.bio).toBe('Moved to a new domain');
    expect(db.getNetworkFeed()).toHaveLength(0);

    manager.closeAll();
  });
});

describe('Architectural Hardening: Key Rotation Certificates, Archive Hashes, Sync Jitter & Proxy Config', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-arch-hardening-'));
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  it('verifies planned Ed25519 key rotations (single-hop and multi-hop) while rejecting forged certificates, and supports emergency re-pinning', async () => {
    const aliceDb = new StudioDatabase(dir, 'alice.sqlite');
    const bobDb = new StudioDatabase(dir, 'bob.sqlite');
    const aliceExportDir = path.join(dir, 'alice-site');

    aliceDb.updateProfile({
      siteUrl: 'https://alice.ring.test',
      displayName: 'Alice',
    });
    bobDb.updateProfile({
      siteUrl: 'https://bob.ring.test',
      displayName: 'Bob',
    });

    aliceDb.createItem({
      type: 'post',
      title: 'Post under Key 1',
      commentary: 'Signed with initial Ed25519 keypair',
    });
    new StaticSiteGenerator(aliceDb).generateToDirectory(aliceExportDir);
    const key1Pem = aliceDb.getKeys().publicKeyPem;

    // 1. Bob adds Alice and crawls her site (TOFU pins Key 1)
    const friendRecord = bobDb.addOrUpdateFriend({
      siteUrl: 'https://alice.ring.test',
      displayName: 'Alice',
    });
    const crawler = new RingCrawler(bobDb);
    const firstCrawl = await crawler.crawlFriendSite('https://alice.ring.test', aliceExportDir);
    expect(firstCrawl.success).toBe(true);
    expect(firstCrawl.keyChangedWarning).toBeFalsy();
    expect(bobDb.getSiteKey('https://alice.ring.test')?.publicKeyPem).toBe(key1Pem);
    expect(bobDb.getFriendBySiteUrl('https://alice.ring.test')?.keyStatus).toBe('pinned');

    // 2. Alice rotates her signing key (Key 1 -> Key 2) and exports her site
    const rot1 = aliceDb.rotateSigningKeys();
    expect(rot1.publicKeyPem).not.toBe(key1Pem);
    expect(rot1.rotationCount).toBe(1);
    aliceDb.createItem({
      type: 'post',
      title: 'Post under Key 2',
      commentary: 'Signed after planned key rotation',
    });
    new StaticSiteGenerator(aliceDb).generateToDirectory(aliceExportDir);

    // Bob crawls Alice again: verifies KeyRotationCertificate and advances pinned key to Key 2
    const secondCrawl = await crawler.crawlFriendSite('https://alice.ring.test', aliceExportDir);
    expect(secondCrawl.success).toBe(true);
    expect(secondCrawl.keyChangedWarning).toBeFalsy();
    expect(secondCrawl.verifiedSignature).toBe(true);
    expect(secondCrawl.itemsIndexed).toBe(2);
    expect(bobDb.getSiteKey('https://alice.ring.test')?.publicKeyPem).toBe(rot1.publicKeyPem);
    expect(bobDb.getFriendBySiteUrl('https://alice.ring.test')?.keyStatus).toBe('pinned');

    // 3. Multi-hop rotation: Alice rotates twice (Key 2 -> Key 3 -> Key 4) before Bob syncs
    aliceDb.rotateSigningKeys();
    const rot3 = aliceDb.rotateSigningKeys();
    expect(rot3.rotationCount).toBe(3);
    new StaticSiteGenerator(aliceDb).generateToDirectory(aliceExportDir);

    const multiHopCrawl = await crawler.crawlFriendSite('https://alice.ring.test', aliceExportDir);
    expect(multiHopCrawl.success).toBe(true);
    expect(multiHopCrawl.keyChangedWarning).toBeFalsy();
    expect(bobDb.getSiteKey('https://alice.ring.test')?.publicKeyPem).toBe(rot3.publicKeyPem);

    // 4. Forged rotation certificate: attacker swaps key without Alice's private key
    const attackerKeys = generateIdentityKeyPair();
    const forgedCert = createKeyRotationCertificate({
      siteUrl: 'https://alice.ring.test',
      oldPublicKeyPem: rot3.publicKeyPem,
      oldPrivateKeyPem: attackerKeys.privateKeyPem, // wrong private key!
      newPublicKeyPem: attackerKeys.publicKeyPem,
    });
    expect(
      verifyKeyRotationChain({
        pinnedPublicKeyPem: rot3.publicKeyPem,
        targetPublicKeyPem: attackerKeys.publicKeyPem,
        did: 'did:web:alice.ring.test',
        siteUrl: 'https://alice.ring.test',
        certificates: [forgedCert],
      })
    ).toBe(false);

    // Write tampered did.json with attacker's key and forged cert
    const tamperedDid = buildDidDocument(
      'https://alice.ring.test',
      attackerKeys.publicKeyPem,
      'alice',
      undefined,
      [forgedCert]
    );
    fs.writeFileSync(
      path.join(aliceExportDir, '.well-known', 'did.json'),
      JSON.stringify(tamperedDid, null, 2),
      'utf8'
    );
    // Also update manifest fingerprint so crawler doesn't skip did.json
    const manifestPath = path.join(aliceExportDir, 'api', 'manifest.json');
    const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    rawManifest.documents.did.sha256 = documentFingerprint(tamperedDid);
    rawManifest.keyRotations = [forgedCert];
    fs.writeFileSync(manifestPath, JSON.stringify(rawManifest, null, 2), 'utf8');

    const forgedCrawl = await crawler.crawlFriendSite('https://alice.ring.test', aliceExportDir);
    expect(forgedCrawl.keyChangedWarning).toBe(true);
    expect(bobDb.getFriendBySiteUrl('https://alice.ring.test')?.keyStatus).toBe('changed');
    // Pinned key remains Alice's legitimate Key 4
    expect(bobDb.getSiteKey('https://alice.ring.test')?.publicKeyPem).toBe(rot3.publicKeyPem);

    // 5. Emergency recovery: Bob trusts the new key only after reviewing its fingerprint (phase 6:
    // no more "clear the pin and take whatever comes next")
    const changed = bobDb.getFriendBySiteUrl('https://alice.ring.test')!;
    expect(changed.candidateFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(() => bobDb.trustNewFriendKey(friendRecord.id, 'deadbeef')).toThrow(/doesn't match/);
    const recoveredFriend = bobDb.trustNewFriendKey(friendRecord.id, changed.candidateFingerprint!);
    expect(recoveredFriend.keyStatus).toBe('pinned');
    expect(recoveredFriend.candidateFingerprint).toBeUndefined();
    expect(spkiFingerprint(bobDb.getSiteKey('https://alice.ring.test')!.publicKeyPem)).toBe(changed.candidateFingerprint);

    aliceDb.close();
    bobDb.close();
  });

  it('attaches content-addressed sha256 fingerprints to monthly archive entries in items.json', () => {
    const db = new StudioDatabase(dir, 'archive.sqlite');
    db.updateProfile({ siteUrl: 'https://archive.ring.test', displayName: 'Archivist' });

    // Create 55 recent items + 1 old item (>90 days ago) so splitItemsForPublishing archives the old one
    for (let i = 0; i < 55; i++) {
      db.createItem({ type: 'post', title: `Recent ${i}`, commentary: `Body ${i}` });
    }
    const oldItem = db.createItem({ type: 'post', title: 'Old 2024 Post', commentary: 'From 2024' });
    const rawSqlite = new DatabaseSync(path.join(dir, 'archive.sqlite'));
    rawSqlite
      .prepare(`UPDATE items SET created_at = '2024-05-15T12:00:00.000Z', updated_at = '2024-05-15T12:00:00.000Z' WHERE id = ?`)
      .run(oldItem.id);
    rawSqlite.close();

    const publishedBundle = db.buildSignedSiteBundle({ publish: true });
    expect(publishedBundle.archives).toBeDefined();
    expect(publishedBundle.archives!.length).toBe(1);
    const monthArchive = publishedBundle.archives![0];
    const monthIndex = publishedBundle.items.archive?.months.find((m) => m.month === '2024-05');
    expect(monthIndex).toBeDefined();
    expect(monthIndex!.sha256).toBe(documentFingerprint(monthArchive.doc));

    db.close();
  });

  it('staggers scheduled jobs with per-persona sync jitter, isolates proxy settings in local_settings, and encodes QR matrices', () => {
    let now = new Date('2026-06-01T12:00:00.000Z');
    const scheduler = new Scheduler({
      configPath: path.join(dir, 'schedules.json'),
      listPersonaIds: () => ['default', 'pseudonym'],
      now: () => now,
      random: () => 0.5, // 50% of jitter window
      runner: {
        sync: async () => ({ at: now.toISOString(), status: 'ok', message: 'synced' }),
        publish: async () => ({ at: now.toISOString(), status: 'ok', message: 'published' }),
      },
    });

    const updated = scheduler.setPersonaSchedule('default', {
      sync: { enabled: true, preset: { kind: 'interval', minutes: 60 }, jitterMinutes: 10 },
    });
    expect(updated.sync.jitterMinutes).toBe(10);
    // 0.5 * 10 minutes = 5 minutes (300,000 ms)
    expect(updated.sync.nextJitterMs).toBe(5 * 60 * 1000);
    expect(jobNextRunAt(updated.sync).toISOString()).toBe('2026-06-01T13:05:00.000Z');

    // Proxy settings are stored per-persona and never exported in the public site bundle
    const db = new StudioDatabase(dir, 'proxy.sqlite');
    expect(parseProxyUrl('socks5h://127.0.0.1:9050')).toEqual({
      protocol: 'socks5h:',
      host: '127.0.0.1',
      port: 9050,
    });
    expect(() => parseProxyUrl('ftp://127.0.0.1:21')).toThrow(/Unsupported proxy protocol/);

    const savedProxy = db.setProxySettings({
      enabled: true,
      proxyUrl: 'socks5h://127.0.0.1:9050',
    });
    expect(savedProxy).toEqual({ enabled: true, proxyUrl: 'socks5h://127.0.0.1:9050' });
    expect(db.getProxySettings()).toEqual(savedProxy);
    const bundleJson = JSON.stringify(db.buildSignedSiteBundle({ publish: true }));
    expect(bundleJson).not.toContain('9050');
    expect(bundleJson).not.toContain('socks5h');
    db.close();

    // QR matrix encodes a webring:// capability link cleanly
    const qr = encodeQrMatrix('webring://ring-request?token=eyJ2IjoxLCJyaW5nSWQiOiJyaW5nLTEifQ');
    expect(qr).not.toBeNull();
    expect(qr!.length).toBeGreaterThanOrEqual(29);
    expect(qr![0][0]).toBe(true); // top-left finder pattern corner
  });

  it("downloads a saved post's image through the persona proxy", async () => {
    // A local HTTP CONNECT proxy that records where it was asked to connect, then refuses
    const tunnels: string[] = [];
    const proxy = http.createServer();
    proxy.on('connect', (req, socket) => {
      tunnels.push(String(req.url));
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const port = (proxy.address() as { port: number }).port;
    try {
      const db = new StudioDatabase(dir, 'saver.sqlite');
      db.updateProfile({ siteUrl: 'https://bob.ring.test', displayName: 'Bob' });
      db.setProxySettings({ enabled: true, proxyUrl: `http://127.0.0.1:${port}` });
      const url = 'https://alice.ring.test/api/items.json#item-item-photo';
      db.upsertNetworkFeedEntry({
        friendSiteUrl: 'https://alice.ring.test', friendName: 'Alice', friendAvatarUrl: '', friendDid: 'did:web:alice.ring.test',
        entryType: 'post', title: 'Photo', canonicalUrl: url, targetUrl: url, commentary: '', tags: [],
        mediaUrl: 'https://alice.ring.test/media/photo.jpg', createdAt: new Date().toISOString(), verifiedSignature: true,
      });
      const saved = await savePost(db, new MediaLibrary(path.join(dir, 'saver-media')), url);
      expect(tunnels).toEqual(['alice.ring.test:443']);
      expect(saved.localMediaUrl).toBeFalsy(); // the proxy refused, so the post is saved without a copy
      db.close();
    } finally {
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }
  });

  it('routes the Studio window through the persona proxy', () => {
    expect(planWindowProxy({ enabled: false, proxyUrl: 'socks5h://127.0.0.1:9050' })).toEqual({
      key: 'system',
      config: { mode: 'system' },
    });
    expect(planWindowProxy({ enabled: true, proxyUrl: '' }).config).toEqual({ mode: 'system' });
    // Chromium's SOCKS5 resolves names at the proxy, so socks5h maps to socks5
    expect(planWindowProxy({ enabled: true, proxyUrl: 'socks5h://127.0.0.1:9050' }).config).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'socks5://127.0.0.1:9050',
      proxyBypassRules: '127.0.0.1,localhost,[::1]',
    });
    const httpPlan = planWindowProxy({ enabled: true, proxyUrl: 'http://me:s%40cret@[::1]:3128' });
    expect(httpPlan.config.proxyRules).toBe('http://[::1]:3128');
    expect(httpPlan.credentials).toEqual({ username: 'me', password: 's@cret' });
  });
});

describe('Right-click edit menu', () => {
  const flags = {
    canUndo: true,
    canRedo: false,
    canCut: true,
    canCopy: true,
    canPaste: true,
    canDelete: true,
    canSelectAll: true,
    canEditRichly: false,
  };
  const base = {
    isEditable: false,
    selectionText: '',
    editFlags: flags,
    misspelledWord: '',
    dictionarySuggestions: [] as string[],
    linkURL: '',
  };
  const actions = () => ({
    replaceMisspelling: vi.fn(),
    addToDictionary: vi.fn(),
    copyText: vi.fn(),
    openExternal: vi.fn(),
  });

  it('offers Cut, Copy and Paste in text fields, enabled by what the field allows', () => {
    const items = buildEditContextMenu({ ...base, isEditable: true }, actions());
    const roles = items.map((item) => item.role ?? item.type);
    expect(roles).toEqual(['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'delete', 'separator', 'selectAll']);
    expect(items.find((item) => item.role === 'redo')?.enabled).toBe(false);
    expect(items.find((item) => item.role === 'paste')?.enabled).toBe(true);
  });

  it('offers only Copy for selected text outside a field, and nothing when there is no selection', () => {
    expect(buildEditContextMenu({ ...base, selectionText: 'hello' }, actions()).map((item) => item.role)).toEqual(['copy']);
    expect(buildEditContextMenu(base, actions())).toEqual([]);
  });

  it('puts spelling suggestions first and replaces the word when one is picked', () => {
    const act = actions();
    const items = buildEditContextMenu(
      { ...base, isEditable: true, misspelledWord: 'webrnig', dictionarySuggestions: ['webring', 'webbing'] },
      act,
    );
    expect(items.slice(0, 3).map((item) => item.label)).toEqual(['webring', 'webbing', 'Add to Dictionary']);
    (items[0].click as () => void)();
    expect(act.replaceMisspelling).toHaveBeenCalledWith('webring');
    (items[2].click as () => void)();
    expect(act.addToDictionary).toHaveBeenCalledWith('webrnig');
  });

  it('copies and opens web links, and only copies other links', () => {
    const act = actions();
    const web = buildEditContextMenu({ ...base, linkURL: 'https://example.com/a' }, act);
    expect(web.map((item) => item.label)).toEqual(['Copy Link Address', 'Open Link in Browser']);
    (web[0].click as () => void)();
    (web[1].click as () => void)();
    expect(act.copyText).toHaveBeenCalledWith('https://example.com/a');
    expect(act.openExternal).toHaveBeenCalledWith('https://example.com/a');
    expect(buildEditContextMenu({ ...base, linkURL: 'javascript:alert(1)' }, act)).toEqual([]);
    expect(buildEditContextMenu({ ...base, linkURL: 'webring://add?x=1' }, act).map((item) => item.label)).toEqual([
      'Copy Link Address',
    ]);
  });
});

describe('Guided setup: GitHub sign-in, site creation, publish and live check', () => {
  let dir: string;
  let managers: PersonaManager[] = [];
  const openManager = () => {
    const manager = new PersonaManager(dir, { keyCipher: TEST_CIPHER });
    managers.push(manager);
    return manager;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-guided-setup-'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const manager of managers) manager.getActiveContext().db.close();
    managers = [];
    removeTempDir(dir);
  });

  /** A scripted GitHub device-flow endpoint: each poll returns the next answer. */
  function deviceFlowFetch(answers: Array<Record<string, unknown>>) {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = async (url: string, init?: { body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      calls.push({ url, body });
      const reply = url.endsWith('/login/device/code')
        ? { device_code: 'dev-123', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 5, expires_in: 900 }
        : answers.shift() || { error: 'expired_token' };
      return { status: 200, text: async () => JSON.stringify(reply) };
    };
    return { fetchImpl, calls };
  }

  /** A fake GitHub API for the setup service. */
  function fakeGitHub(options: { existing?: 'none' | 'foreign' | 'studio'; build?: PagesBuildStatus } = {}) {
    const created: string[] = [];
    const api: SetupGitHubApi = {
      getGitHubUser: async (token) => (token === 'gho_good' ? { login: 'Alice' } : null),
      createPagesRepo: async (_token, owner, repo) => {
        if (!options.existing || options.existing === 'none') {
          created.push(`${owner}/${repo}`);
          return { status: 'created', owner, repo, defaultBranch: 'main' };
        }
        return {
          status: 'exists',
          owner,
          repo,
          defaultBranch: 'main',
          canPush: true,
          isEmpty: false,
          publishedByStudio: options.existing === 'studio',
        };
      },
      getPagesBuildStatus: async () => options.build || { status: 'built' },
    };
    return { api, created };
  }

  it('runs the GitHub device sign-in: pending, slow down, approved, and refusals', async () => {
    const { fetchImpl, calls } = deviceFlowFetch([
      { error: 'authorization_pending' },
      { error: 'slow_down', interval: 10 },
      { access_token: 'gho_good', scope: 'public_repo' },
    ]);
    let clock = 1_000_000;
    const login = new GitHubDeviceLogin(fetchImpl, () => 'client-1', () => clock);
    const started = await login.start();
    expect(started).toMatchObject({ userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', intervalSeconds: 5 });
    expect(JSON.stringify(started)).not.toContain('dev-123'); // the device code stays in the engine
    expect(calls[0].body).toEqual({ client_id: 'client-1', scope: 'public_repo' });

    const slept: number[] = [];
    const result = await login.waitForApproval(started.loginId, 120_000, async (ms) => {
      slept.push(ms);
      clock += ms;
    });
    expect(result).toEqual({ status: 'approved', token: 'gho_good', scope: 'public_repo' });
    expect(slept).toEqual([5000, 10000]); // slow_down raises the interval
    expect(calls[1].body).toMatchObject({ device_code: 'dev-123', grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
    expect(await login.poll(started.loginId)).toMatchObject({ status: 'error' }); // finished logins can't be reused

    const denied = new GitHubDeviceLogin(deviceFlowFetch([{ error: 'access_denied' }]).fetchImpl, () => 'client-1');
    expect(await denied.poll((await denied.start()).loginId)).toMatchObject({ status: 'denied' });

    let late = 0;
    const expired = new GitHubDeviceLogin(deviceFlowFetch([]).fetchImpl, () => 'client-1', () => late);
    const expiring = await expired.start();
    late = Date.parse(expiring.expiresAt) + 1;
    expect(await expired.poll(expiring.loginId)).toMatchObject({ status: 'expired' });

    const unconfigured = new GitHubDeviceLogin(deviceFlowFetch([]).fetchImpl, () => '');
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.start()).rejects.toThrow(/access token instead/);
  });

  it('takes a new persona from nothing to a configured GitHub Pages site', async () => {
    const manager = openManager();
    const ctx = manager.getActiveContext();
    ctx.db.updateProfile({ publishSettings: { deployMethod: 'github' } });
    const { api, created } = fakeGitHub();
    const deps = { github: api };

    let status = await getSetupStatus(ctx, { checkGitHub: true }, deps);
    expect(status.steps.map((s) => [s.id, s.state])).toEqual([
      ['profile', 'todo'],
      ['github', 'todo'],
      ['site', 'todo'],
      ['published', 'todo'],
      ['live', 'todo'],
    ]);
    expect(status.nextStep).toBe('profile');

    ctx.db.updateProfile({ displayName: 'Alice' });
    await expect(connectGitHub(ctx, 'gho_bad', deps)).rejects.toThrow(/rejected/);
    expect(await connectGitHub(ctx, 'gho_good', deps)).toEqual({ login: 'Alice' });
    // Sealed like any publish secret: the profile only shows the placeholder
    expect(ctx.db.getProfile().publishSettings.githubToken).toBe(STORED_SECRET_PLACEHOLDER);
    expect(ctx.db.getProfile().publishSettings.githubOwner).toBe('Alice');

    const site = await configureGitHubSite(ctx, {}, deps);
    expect(created).toEqual(['Alice/Alice.github.io']);
    expect(site).toMatchObject({
      owner: 'Alice',
      repo: 'Alice.github.io',
      branch: 'main', // a <login>.github.io repo is served from its default branch
      siteUrl: 'https://alice.github.io',
      did: 'did:web:alice.github.io',
      created: true,
    });
    const profile = ctx.db.getProfile();
    expect(profile.siteUrl).toBe('https://alice.github.io');
    expect(profile.handle).toBe('alice.github.io');

    status = await getSetupStatus(ctx, { checkGitHub: true }, deps);
    expect(status.githubLogin).toBe('Alice');
    expect(status.steps.filter((s) => s.state === 'done').map((s) => s.id)).toEqual(['profile', 'github', 'site']);
    expect(status.nextStep).toBe('published');

    // A hand-edited address that doesn't match the repo is flagged
    ctx.db.updateProfile({ siteUrl: 'https://elsewhere.example' });
    status = await getSetupStatus(ctx, {}, deps);
    expect(status.steps.find((s) => s.id === 'site')).toMatchObject({ state: 'attention' });
    expect(status.steps.find((s) => s.id === 'site')!.detail).toContain('https://alice.github.io');
  });

  it('reuses its own repo, refuses to overwrite someone else\'s, and protects an address in use', async () => {
    const manager = openManager();
    const ctx = manager.getActiveContext();
    ctx.db.updateProfile({ displayName: 'Alice' });
    await connectGitHub(ctx, 'gho_good', { github: fakeGitHub().api });

    await expect(configureGitHubSite(ctx, {}, { github: fakeGitHub({ existing: 'foreign' }).api })).rejects.toThrow(
      /won't overwrite it/
    );
    const reused = await configureGitHubSite(ctx, {}, { github: fakeGitHub({ existing: 'studio' }).api });
    expect(reused).toMatchObject({ created: false, siteUrl: 'https://alice.github.io' });

    // A project repo is served from a sub-path and published to gh-pages
    ctx.db.addOrUpdateFriend({ siteUrl: 'https://bob.example', displayName: 'Bob' });
    await expect(
      configureGitHubSite(ctx, { repoName: 'webring' }, { github: fakeGitHub().api })
    ).rejects.toThrow(/changes its identity/);
    const moved = await configureGitHubSite(ctx, { repoName: 'webring', allowAddressChange: true }, { github: fakeGitHub().api });
    expect(moved).toMatchObject({ branch: 'gh-pages', siteUrl: 'https://alice.github.io/webring', did: 'did:web:alice.github.io:webring' });
    expect(expectedGitHubSiteUrl('Alice', 'webring', 'https://me.example/')).toBe('https://me.example');
  });

  it('publishes and checks the live site: building, live, out of date and wrong key', async () => {
    const manager = openManager();
    const ctx = manager.getActiveContext();
    ctx.db.updateProfile({ displayName: 'Alice' });
    await connectGitHub(ctx, 'gho_good', { github: fakeGitHub().api });
    await configureGitHubSite(ctx, {}, { github: fakeGitHub().api });

    expect(await checkLiveSite(ctx, { github: fakeGitHub().api })).toMatchObject({ state: 'not-published' });

    const published = await publishGitHubSite(
      ctx,
      { userDataDir: dir, tempDir: dir },
      {
        publish: async (c) => {
          c.siteGenerator.recordPublished(c.db.buildSignedSiteBundle({ publish: true }));
          return { success: true, mode: 'github-pages', destination: 'x', filesPublished: 9, message: 'Pushed.' };
        },
      }
    );
    expect(published.success).toBe(true);

    const fetched: string[] = [];
    const offline = async (url: string) => {
      fetched.push(url);
      throw new Error('HTTP 404');
    };
    const building = await checkLiveSite(ctx, { github: fakeGitHub({ build: { status: 'building' } }).api, fetchJson: offline });
    expect(building.state).toBe('building');
    expect(fetched[0]).toMatch(/^https:\/\/alice\.github\.io\/\.well-known\/did\.json\?check=\d+$/);
    expect((await getSetupStatus(ctx)).steps.find((s) => s.id === 'live')).toMatchObject({ state: 'todo' });

    const key = ctx.db.getProfile().publicKeyPem;
    const manifestAt = ctx.db.getPublishedManifestUpdatedAt()!;
    const site = (manifestUpdatedAt: string, publicKeyPem = key) => async (url: string) =>
      url.includes('did.json') ? { verificationMethod: [{ publicKeyPem }] } : { updatedAt: manifestUpdatedAt };

    expect(await checkLiveSite(ctx, { github: fakeGitHub().api, fetchJson: site('2000-01-01T00:00:00.000Z') })).toMatchObject({
      state: 'stale',
    });
    expect(await checkLiveSite(ctx, { github: fakeGitHub().api, fetchJson: site(manifestAt, 'another key') })).toMatchObject({
      state: 'wrong-key',
    });
    expect((await getSetupStatus(ctx)).steps.find((s) => s.id === 'live')).toMatchObject({ state: 'attention' });

    const live = await checkLiveSite(ctx, { github: fakeGitHub().api, fetchJson: site(manifestAt) });
    expect(live).toMatchObject({ state: 'live', siteUrl: 'https://alice.github.io' });
    const status = await getSetupStatus(ctx, { checkGitHub: true }, { github: fakeGitHub().api });
    expect(status.complete).toBe(true);
    expect(status.nextStep).toBeNull();

    expect(
      await checkLiveSite(ctx, { github: fakeGitHub({ build: { status: 'errored', message: 'Page build failed.' } }).api })
    ).toMatchObject({ state: 'errored', message: expect.stringContaining('Page build failed.') });
  });

  it('exposes guided setup to MCP agents without revealing the GitHub token', async () => {
    const manager = openManager();
    const mcp = new WebringMcpServer(manager, dir);

    const init = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect((init?.result as { instructions?: string }).instructions).toContain('guided-setup');
    const prompts = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'prompts/list' });
    expect((prompts?.result as { prompts: Array<{ name: string }> }).prompts.map((p) => p.name)).toContain('guided-setup');
    const prompt = mcp.getPromptTemplate('guided-setup', {});
    expect(prompt.messages[0].content.text).toContain('webring_github_login_start');
    const tools = mcp.getTools().map((t) => t.name);
    for (const name of [
      'webring_get_setup_status',
      'webring_github_login_start',
      'webring_github_login_poll',
      'webring_setup_github_site',
      'webring_publish',
      'webring_check_live_site',
    ]) {
      expect(tools).toContain(name);
    }

    const status = await mcp.executeToolCall('webring_get_setup_status', { checkGitHub: false });
    expect(status.isError).toBeUndefined();
    expect((status.data as SetupStatus).nextStep).toBe('profile');

    // The stdio server has no keychain: sign-in and publishing need the running app
    for (const [tool, args] of [
      ['webring_github_login_start', {}],
      ['webring_publish', { destination: 'github' }],
      ['webring_setup_github_site', {}],
    ] as const) {
      const res = await mcp.executeToolCall(tool, args);
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain('Open Webring Studio');
    }

    // With the app attached, the agent relays the code and the token goes straight to sealed storage
    const { fetchImpl } = deviceFlowFetch([{ access_token: 'gho_secret_token', scope: 'public_repo' }]);
    const opened: string[] = [];
    mcp.attachAppServices({
      publishPaths: () => ({ userDataDir: dir, tempDir: dir }),
      deviceLogin: new GitHubDeviceLogin(fetchImpl, () => 'client-1'),
      openExternal: (url) => opened.push(url),
    });
    vi.stubGlobal('fetch', async (url: string) =>
      new URL(url).pathname === '/user'
        ? new Response(JSON.stringify({ login: 'Alice' }), { status: 200 })
        : new Response('{}', { status: 404 })
    );
    const start = await mcp.executeToolCall('webring_github_login_start', {});
    const started = start.data as { loginId: string; userCode: string };
    expect(started.userCode).toBe('ABCD-1234');
    expect(opened).toEqual(['https://github.com/login/device']);
    const poll = await mcp.executeToolCall('webring_github_login_poll', { loginId: started.loginId, waitSeconds: 0 });
    expect(poll.data).toEqual({ status: 'approved', login: 'Alice', message: 'Signed in to GitHub as Alice.' });
    expect(JSON.stringify(poll)).not.toContain('gho_secret_token');
    const profile = await mcp.executeToolCall('webring_get_profile', {});
    expect(JSON.stringify(profile)).not.toContain('gho_secret_token');
    expect(manager.getActiveContext().db.getProfile().publishSettings.githubOwner).toBe('Alice');
  });
});

describe('Webring Hubs (optional third-party index)', () => {
  let tempRoot: string;
  let db: StudioDatabase;
  let outDir: string;
  const SITE = 'https://me.dir.test';
  const HUB = 'https://hub.example';

  /**
   * A fake Webring Hub with the PHP edition's API. It checks removal signatures the way
   * `Verify::verifyPayloadSignature` does: Ed25519 over canonicalizeJson(payload), base64url.
   */
  const makeWebringHub = (entries: Array<Record<string, unknown>> = []) => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const listed = new Map<string, { siteUrl: string; publicKeyPem: string }>();
    const nonces = new Set<string>();
    let refreshStatus = 200;
    const request: WebringHubRequester = async (url, init) => {
      calls.push({ method: init.method, url, body: init.body });
      const u = new URL(url);
      if (u.origin !== HUB) throw new Error(`HTTP 404 fetching ${url}`);
      const p = u.pathname;
      if (init.method === 'GET' && p === '/api/info') return { status: 200, json: { title: 'Test Hub' } };
      if (init.method === 'GET' && p === '/api/entries') return { status: 200, json: { total: entries.length, entries } };
      if (init.method === 'GET' && p === '/api/nonce') {
        const nonce = crypto.randomBytes(8).toString('hex');
        nonces.add(nonce);
        return { status: 200, json: { nonce } };
      }
      if (init.method === 'POST' && p === '/api/entries') {
        const siteUrl = String((init.body as { siteUrl?: string }).siteUrl);
        listed.set(siteUrlToDidWeb(siteUrl), { siteUrl, publicKeyPem: db.getProfile().publicKeyPem });
        return { status: 201, json: { entry: { siteUrl } } };
      }
      const refresh = p.match(/^\/api\/entries\/([^/]+)\/refresh$/);
      if (init.method === 'POST' && refresh) {
        if (!listed.has(decodeURIComponent(refresh[1]))) {
          return { status: 404, json: { error: 'not_found', message: 'No such entry.' } };
        }
        return refreshStatus === 200
          ? { status: 200, json: { entry: {} } }
          : { status: refreshStatus, json: { error: 'key_changed', message: 'Key changed.' } };
      }
      const remove = p.match(/^\/api\/entries\/([^/]+)\/remove$/);
      if (init.method === 'POST' && remove) {
        const did = decodeURIComponent(remove[1]);
        const row = listed.get(did);
        if (!row) return { status: 404, json: { error: 'not_found', message: 'No such entry.' } };
        const body = init.body as { siteUrl: string; nonce: string; createdAt: string; signature: string };
        // The real hub binds the signature to its own address, so a removal can't be replayed elsewhere
        const payload = { action: 'remove', siteUrl: row.siteUrl, did, hubUrl: HUB, nonce: body.nonce, createdAt: body.createdAt };
        const ok = crypto.verify(
          null,
          Buffer.from(canonicalizeJson(payload), 'utf8'),
          row.publicKeyPem,
          Buffer.from(body.signature, 'base64url')
        );
        if (!ok) return { status: 403, json: { error: 'invalid_signature', message: 'Bad signature.' } };
        if (!nonces.delete(body.nonce)) return { status: 409, json: { error: 'invalid_nonce', message: 'Bad nonce.' } };
        listed.delete(did);
        return { status: 204, json: undefined };
      }
      return { status: 404, json: { error: 'not_found', message: 'Not found.' } };
    };
    return { calls, listed, request, setRefreshStatus: (status: number) => (refreshStatus = status) };
  };

  // Serves the persona's own published files as its live site
  const liveSite = async (url: string): Promise<unknown> => {
    const parsed = new URL(url);
    const file = path.join(outDir, decodeURIComponent(parsed.pathname));
    if (parsed.origin !== SITE || !fs.existsSync(file)) throw new Error(`HTTP 404 fetching ${url}`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };

  const publish = () => new SitePublisher(new StaticSiteGenerator(db)).publishToLocalDirectory(outDir);

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-hub-'));
    db = new StudioDatabase(tempRoot, 'dir.sqlite');
    db.updateProfile({ siteUrl: SITE, handle: 'me.dir.test', displayName: 'Me' });
    outDir = path.join(tempRoot, 'public_html');
  });

  afterEach(() => {
    db.close();
    removeTempDir(tempRoot);
  });

  it('adds a hub only after it answers /api/info, unlisted by default, https only', async () => {
    const hub = makeWebringHub();
    const service = new WebringHubService(db, { request: hub.request, fetchJson: liveSite });
    const added = await service.add('hub.example/');
    expect(added).toMatchObject({ url: HUB, title: 'Test Hub', listMe: false, state: 'not-listed' });
    await expect(service.add(HUB)).rejects.toThrow(/already/);
    expect(() => normalizeWebringHubUrl('http://hub.example')).toThrow(/https/);
    await expect(service.add('https://not-a-hub.example')).rejects.toThrow();
    // Adding only asks /api/info, and never lists the site
    expect(hub.calls.filter((c) => new URL(c.url).origin === HUB).map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'GET /api/info',
    ]);
  });

  it('treats search results as hints: drops blocked and mismatched entries, off-site avatars, stores nothing', async () => {
    db.addOrUpdateFriend({ siteUrl: 'https://friend.dir.test', displayName: 'Friend' });
    db.setModeration('https://blocked.dir.test', 'block');
    db.setModeration('https://muted.dir.test', 'mute');
    const entry = (name: string, extra: Record<string, unknown> = {}) => ({
      siteUrl: `https://${name}.dir.test`,
      did: siteUrlToDidWeb(`https://${name}.dir.test`),
      displayName: name,
      avatarUrl: `https://${name}.dir.test/media/a.jpg`,
      interests: ['film'],
      ...extra,
    });
    const hub = makeWebringHub([
      entry('stranger', { avatarUrl: 'https://tracker.example/pixel.gif' }),
      entry('friend'),
      entry('blocked'),
      entry('muted'),
      entry('me'),
      entry('liar', { did: 'did:web:someone-else.dir.test' }),
      entry('plain', { siteUrl: 'http://plain.dir.test', did: siteUrlToDidWeb('http://plain.dir.test') }),
    ]);
    const service = new WebringHubService(db, { request: hub.request, fetchJson: liveSite });
    await service.add(HUB);
    const graph = () => {
      const { friends, webrings, endorsements } = db.buildSignedSiteBundle({ publish: true }).connections;
      return JSON.stringify({ friends, webrings, endorsements });
    };
    const before = graph();
    const res = await service.search(HUB, 'film');
    const byName = Object.fromEntries(res.results.map((r) => [r.displayName, r]));
    expect(Object.keys(byName).sort()).toEqual(['friend', 'me', 'muted', 'stranger']);
    expect(byName.stranger.avatarUrl).toBe('');
    expect(byName.friend).toMatchObject({ relation: 'friend', avatarUrl: 'https://friend.dir.test/media/a.jpg' });
    expect(byName.me.relation).toBe('self');
    expect(byName.muted.relation).toBe('muted');
    // Nothing from the hub is kept or published
    expect(db.getFriends().map((f) => f.siteUrl)).toEqual(['https://friend.dir.test']);
    expect(graph()).toBe(before);
    expect(JSON.stringify(db.buildSignedSiteBundle({ publish: true }))).not.toContain('hub.example');
  });

  it('lists the site only after a publish, and unlists it with a request signed by the site key', async () => {
    const hub = makeWebringHub();
    const service = new WebringHubService(db, { request: hub.request, fetchJson: liveSite });
    await service.add(HUB);
    await expect(service.listSite(HUB)).rejects.toThrow(/Publish your site first/);
    expect(publish().success).toBe(true);

    const listed = await service.listSite(HUB);
    expect(listed).toMatchObject({ listMe: true, state: 'listed' });
    expect(hub.calls.at(-1)).toMatchObject({ method: 'POST', body: { siteUrl: SITE } });
    expect(() => service.remove(HUB)).toThrow(/Unlist it/);
    expect(service.list()).toHaveLength(1);

    const unlisted = await service.unlistSite(HUB);
    expect(unlisted).toMatchObject({ listMe: false, state: 'not-listed' });
    expect(hub.listed.size).toBe(0);
    // The signed request carries a signature, never the key
    expect(JSON.stringify(hub.calls)).not.toContain('PRIVATE KEY');
    expect(service.remove(HUB)).toEqual([]);
  });

  it('can forget a listed hub that can no longer be reached, but only when forced', async () => {
    const hub = makeWebringHub();
    let reachable = true;
    const request: typeof hub.request = (url, init) => {
      if (!reachable) return Promise.reject(new Error('write EPROTO SSL alert number 80'));
      return hub.request(url, init);
    };
    const service = new WebringHubService(db, { request, fetchJson: liveSite });
    await service.add(HUB);
    expect(publish().success).toBe(true);
    await service.listSite(HUB);

    reachable = false;
    await expect(service.unlistSite(HUB)).rejects.toThrow(/EPROTO/);
    expect(() => service.remove(HUB)).toThrow(/Unlist it/);
    expect(service.list()).toHaveLength(1);

    expect(service.remove(HUB, { force: true })).toEqual([]);
    expect(service.list()).toEqual([]);
  });

  it('pings listed hubs after publishTo, only once the live site shows that publish', async () => {
    const hub = makeWebringHub();
    const service = new WebringHubService(db, { request: hub.request, fetchJson: liveSite });
    const ctx = {
      persona: { id: 'default' },
      db,
      sitePublisher: new SitePublisher(new StaticSiteGenerator(db)),
      webringHubService: service,
    } as unknown as Parameters<typeof publishTo>[0];
    const paths = { userDataDir: tempRoot, tempDir: tempRoot };
    const refreshes = () => hub.calls.filter((c) => c.url.includes('/refresh')).length;

    await service.add(HUB);
    expect((await publishTo(ctx, 'local', paths, { targetDir: outDir })).success).toBe(true);
    // Not listed: a publish pings nothing
    expect(refreshes()).toBe(0);
    await service.listSite(HUB);

    // The live site still shows the previous publish: the ping waits
    const staleCopy = fs.readFileSync(path.join(outDir, 'api/manifest.json'), 'utf8');
    db.updateProfile({ tagline: 'Something new' });
    const liveLagging = async (url: string) =>
      new URL(url).pathname === '/api/manifest.json' ? JSON.parse(staleCopy) : liveSite(url);
    const lagging = new WebringHubService(db, { request: hub.request, fetchJson: liveLagging });
    await publishTo({ ...ctx, webringHubService: lagging } as typeof ctx, 'local', paths, { targetDir: outDir });
    expect(lagging.hasPendingPings()).toBe(true);
    expect(refreshes()).toBe(0);

    // Once the live site shows it, the hub is asked to re-read
    expect(await service.flushPendingPings()).toEqual([{ url: HUB, outcome: 'pinged' }]);
    expect(refreshes()).toBe(1);
    expect(service.hasPendingPings()).toBe(false);
    expect(service.list()[0].lastPingAt).toBeTruthy();
  });

  it('MCP: a publish schedules the ping follow-ups, and Sync All sends a ping that was waiting', async () => {
    const manager = new PersonaManager(path.join(tempRoot, 'studio'));
    try {
      const ctx = manager.getActiveContext();
      ctx.db.updateProfile({ siteUrl: SITE, handle: 'me.dir.test', displayName: 'Me' });
      ctx.db.updateProfile({ publishSettings: { ...ctx.db.getProfile().publishSettings, exportPath: outDir } });
      const hub = makeWebringHub();
      // A manifest the host is still serving from the previous publish, or null once it's live
      let lagging: unknown = null;
      const live = async (url: string) =>
        lagging && new URL(url).pathname === '/api/manifest.json' ? lagging : liveSite(url);
      ctx.webringHubService = new WebringHubService(ctx.db, { request: hub.request, fetchJson: live });
      const refreshes = () => hub.calls.filter((c) => c.url.includes('/refresh')).length;

      const mcp = new WebringMcpServer(manager, tempRoot);
      const published: string[] = [];
      mcp.attachAppServices({
        publishPaths: () => ({ userDataDir: tempRoot, tempDir: tempRoot }),
        deviceLogin: {} as GitHubDeviceLogin,
        onPublished: (personaId) => published.push(personaId),
      });

      expect((await mcp.executeToolCall('webring_publish', { destination: 'local' })).isError).toBeUndefined();
      expect(published).toEqual([ctx.persona.id]);
      await ctx.webringHubService.add(HUB);
      await ctx.webringHubService.listSite(HUB);

      // GitHub Pages hasn't caught up: the ping waits, and the app is told to follow up
      lagging = JSON.parse(fs.readFileSync(path.join(outDir, 'api/manifest.json'), 'utf8'));
      ctx.db.updateProfile({ tagline: 'Something new' });
      expect((await mcp.executeToolCall('webring_publish', { destination: 'local' })).isError).toBeUndefined();
      expect(published).toEqual([ctx.persona.id, ctx.persona.id]);
      expect(ctx.webringHubService.hasPendingPings()).toBe(true);
      expect(refreshes()).toBe(0);

      // Once the host shows it, the MCP Sync All sends it, like the Sync button
      lagging = null;
      const sync = await mcp.executeToolCall('webring_crawl_all_friends', {});
      expect((sync.data as { webringHubs: unknown }).webringHubs).toEqual([{ url: HUB, outcome: 'pinged' }]);
      expect(refreshes()).toBe(1);
      expect(ctx.webringHubService.hasPendingPings()).toBe(false);
    } finally {
      manager.closeAll();
    }
  });

  it('drops a ping that never goes live, and respects a hub that removed the listing', async () => {
    const hub = makeWebringHub();
    let now = new Date('2026-11-01T00:00:00Z');
    const neverLive = async () => ({ updatedAt: '2000-01-01T00:00:00Z' });
    const service = new WebringHubService(db, { request: hub.request, fetchJson: neverLive, now: () => now });
    publish();
    await service.add(HUB);
    await service.listSite(HUB);

    service.markPublished('2026-11-01T00:00:00.000Z');
    expect(await service.flushPendingPings()).toEqual([{ url: HUB, outcome: 'waiting' }]);
    now = new Date(now.getTime() + WEBRING_HUB_PING_MAX_WAIT_MS + 1000);
    expect(await service.flushPendingPings()).toEqual([{ url: HUB, outcome: 'dropped' }]);
    expect(service.hasPendingPings()).toBe(false);

    // The operator deleted the entry: Studio stops, and doesn't quietly re-submit
    const live = new WebringHubService(db, { request: hub.request, fetchJson: liveSite, now: () => now });
    hub.listed.clear();
    live.markPublished(db.getPublishedManifestUpdatedAt());
    const [result] = await live.flushPendingPings();
    expect(result.outcome).toBe('not-listed');
    expect(live.list()[0]).toMatchObject({ listMe: false, state: 'not-listed' });
    const submissions = hub.calls.filter((c) => c.method === 'POST' && new URL(c.url).pathname === '/api/entries');
    expect(submissions).toHaveLength(1);
  });

  it('marks a listing whose key the hub refuses as key-changed', async () => {
    const hub = makeWebringHub();
    const service = new WebringHubService(db, { request: hub.request, fetchJson: liveSite });
    publish();
    await service.add(HUB);
    await service.listSite(HUB);
    hub.setRefreshStatus(409);
    service.markPublished(db.getPublishedManifestUpdatedAt());
    const [result] = await service.flushPendingPings();
    expect(result.outcome).toBe('key-changed');
    expect(service.list()[0].state).toBe('key-changed');
  });

  it('keeps hubs per persona and out of the published export', async () => {
    const hub = makeWebringHub();
    await new WebringHubService(db, { request: hub.request }).add(HUB);
    const other = new StudioDatabase(tempRoot, 'other.sqlite');
    try {
      expect(other.getWebringHubs()).toEqual([]);
    } finally {
      other.close();
    }
    publish();
    const walk = (dir: string): string[] =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    for (const file of walk(outDir)) {
      if (/\.(json|html)$/.test(file)) expect(fs.readFileSync(file, 'utf8')).not.toContain('hub.example');
    }
  });

  it('moves the pre-rename directoriesJson and webringHubsJson settings into webring_hubs once, without losing data', () => {
    const raw = (d: StudioDatabase) => (d as unknown as { db: DatabaseSync }).db;
    const setting = (d: StudioDatabase, key: string) =>
      (raw(d).prepare('SELECT value FROM local_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
    const saved = [{ url: HUB, title: 'Test Hub', addedAt: '2026-11-01T00:00:00.000Z', listMe: true, state: 'listed' }];
    raw(db).prepare("INSERT INTO local_settings (key, value) VALUES ('directoriesJson', ?)").run(JSON.stringify(saved));

    expect(db.getWebringHubs()).toMatchObject([{ ...saved[0], pingEnabled: true, extensions: [] }]);
    expect(setting(db, 'directoriesJson')).toBeUndefined();
    expect(setting(db, 'webringHubsJson')).toBeUndefined();

    // Survives a reopen, and a stray old key never overwrites the migrated row
    db.close();
    db = new StudioDatabase(tempRoot, 'dir.sqlite');
    raw(db).prepare("INSERT INTO local_settings (key, value) VALUES ('directoriesJson', '[]')").run();
    expect(db.getWebringHubs()).toMatchObject([{ ...saved[0], pingEnabled: true, extensions: [] }]);
    expect(setting(db, 'directoriesJson')).toBeUndefined();
  });

  it('sends hub API calls through the private-network guard', async () => {
    await expect(
      requestPublicJson('https://127.0.0.1:9/api/entries', { method: 'POST', body: { siteUrl: SITE } })
    ).rejects.toThrow(/private or local network address/);
  });

  describe('hub extensions: key-witness', () => {
    const FRIEND = 'https://friend.witness.test';
    const FRIEND_DID = siteUrlToDidWeb(FRIEND);
    const OTHER_HUB = 'https://plain-hub.example';
    const pemOf = () =>
      crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();

    /**
     * Two fake hubs: one advertising key-witness v1 (answers with `witness`), one with no
     * extensions. Records every request so tests can tell who was asked about what.
     */
    const makeWitnessWebringHubs = (witness: (did: string) => { status: number; json: unknown }) => {
      const calls: string[] = [];
      const request: WebringHubRequester = async (url, init) => {
        calls.push(`${init.method} ${url}`);
        const u = new URL(url);
        if (u.pathname === '/api/info') {
          return u.origin === HUB
            ? {
                status: 200,
                json: {
                  title: 'Witness Hub',
                  extensions: [
                    { id: 'key-witness', version: '1.0.0', apiVersion: 1 },
                    { id: 'future-thing', version: '0.1.0', apiVersion: 3 },
                    { id: 'Bad Id', version: '1', apiVersion: 1 },
                  ],
                },
              }
            : { status: 200, json: { title: 'Plain Hub' } };
        }
        const m = u.pathname.match(/^\/api\/ext\/key-witness\/v1\/keys\/([^/]+)$/);
        if (u.origin === HUB && init.method === 'GET' && m) return witness(decodeURIComponent(m[1]));
        return { status: 404, json: { error: 'not_found', message: 'Not found.' } };
      };
      return { calls, request };
    };

    it('reads advertised extensions from /api/info and keeps only well-formed ones', async () => {
      const hubs = makeWitnessWebringHubs(() => ({ status: 404, json: {} }));
      const service = new WebringHubService(db, { request: hubs.request, fetchJson: liveSite });
      const witness = await service.add(HUB);
      const plain = await service.add(OTHER_HUB);
      expect(witness.extensions).toEqual([
        { id: 'key-witness', version: '1.0.0', apiVersion: 1 },
        { id: 'future-thing', version: '0.1.0', apiVersion: 3 },
      ]);
      expect(plain.extensions).toEqual([]);
      expect(webringHubSupports(witness, 'key-witness')).toBe(true);
      // Unknown ids, or a known id at an API version Studio doesn't speak, are not used
      expect(webringHubSupports(witness, 'future-thing')).toBe(false);
      expect(webringHubSupports({ ...witness, extensions: [{ id: 'key-witness', version: '2', apiVersion: 2 }] }, 'key-witness')).toBe(false);
      expect(parseWebringHubExtensions({ extensions: 'nope' })).toEqual([]);
    });

    it('fingerprints keys the same way as the PHP hub (shared vector)', () => {
      // Same vector as webring-hub-php/scripts/smoke-extensions.php: seed of 32 0x07 bytes
      const pem =
        '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=\n-----END PUBLIC KEY-----\n';
      expect(publicKeyFingerprint(pem)).toBe('324be2dea8bc44461b0233e51fa48902ed6b1cc671e7739af2551e0bfe68f54e');
    });

    it('compares the pinned key with witnesses, asks only hubs with the extension, stores nothing', async () => {
      const pinnedPem = pemOf();
      const otherPem = pemOf();
      db.addOrUpdateFriend({ siteUrl: FRIEND, displayName: 'Friend' });
      expect(db.pinSiteKey(FRIEND, FRIEND_DID, pinnedPem)).toBe('pinned');
      const pinnedFp = publicKeyFingerprint(pinnedPem);
      const otherFp = publicKeyFingerprint(otherPem);

      let answer: { status: number; json: unknown } = {
        status: 200,
        json: {
          did: FRIEND_DID,
          siteUrl: FRIEND,
          current: { fingerprint: pinnedFp, since: '2026-01-01T00:00:00.000Z' },
          history: [
            { fingerprint: pinnedFp, outcome: 'first-seen', firstSeenAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-11-01T00:00:00.000Z' },
            { fingerprint: otherFp, outcome: 'rejected', firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-02T00:00:00.000Z' },
          ],
        },
      };
      const hubs = makeWitnessWebringHubs(() => answer);
      const service = new WebringHubService(db, { request: hubs.request, fetchJson: liveSite });
      await service.add(HUB);
      await service.add(OTHER_HUB);

      const settingsBefore = JSON.stringify(db.getWebringHubs());
      const friendsBefore = JSON.stringify(db.getFriends());
      hubs.calls.length = 0;

      const match = await service.checkKeyWithWebringHubs(FRIEND);
      expect(match.pinnedFingerprint).toBe(pinnedFp);
      expect(match.results).toEqual([
        expect.objectContaining({
          webringHubUrl: HUB,
          result: 'match',
          since: '2026-01-01T00:00:00.000Z',
          pinnedKeySeen: true,
          currentOutcome: 'first-seen',
          rejectedKeys: 1,
        }),
      ]);
      // Only the witness hub was asked about the friend; the plain one wasn't contacted
      expect(hubs.calls).toEqual([`GET ${HUB}/api/ext/key-witness/v1/keys/${encodeURIComponent(FRIEND_DID)}`]);

      // The hub followed a signed rotation to a key Studio hasn't seen
      answer = {
        status: 200,
        json: {
          did: FRIEND_DID,
          current: { fingerprint: otherFp, since: '2026-11-01T00:00:00.000Z' },
          history: [
            { fingerprint: pinnedFp, outcome: 'first-seen' },
            { fingerprint: otherFp, outcome: 'rotated' },
          ],
        },
      };
      const mismatch = await service.checkKeyWithWebringHubs(FRIEND);
      expect(mismatch.results[0]).toMatchObject({ result: 'mismatch', currentOutcome: 'rotated', pinnedKeySeen: true, rejectedKeys: 0 });

      // An answer about a different DID is not trusted
      answer = { status: 200, json: { did: 'did:web:someone-else.test', current: { fingerprint: pinnedFp } } };
      expect((await service.checkKeyWithWebringHubs(FRIEND)).results[0].result).toBe('error');

      answer = { status: 404, json: { error: 'not_found' } };
      expect((await service.checkKeyWithWebringHubs(FRIEND)).results[0].result).toBe('not-listed');

      // Nothing was stored, the pinned key is unchanged, and nothing reaches the export
      expect(JSON.stringify(db.getWebringHubs())).toBe(settingsBefore);
      expect(JSON.stringify(db.getFriends())).toBe(friendsBefore);
      expect(db.getSiteKey(FRIEND)?.publicKeyPem).toBe(pinnedPem);
      const bundle = JSON.stringify(db.buildSignedSiteBundle({ publish: true }));
      expect(bundle).not.toContain('key-witness');
      expect(bundle).not.toContain(otherFp);
    });

    it('refuses to check a site with no pinned key, and re-reads stale hub info first', async () => {
      const hubs = makeWitnessWebringHubs(() => ({ status: 404, json: {} }));
      let clock = new Date('2026-11-12T00:00:00.000Z');
      const service = new WebringHubService(db, { request: hubs.request, fetchJson: liveSite, now: () => clock });
      await service.add(HUB);
      await expect(service.checkKeyWithWebringHubs('https://unknown.witness.test')).rejects.toThrow(/pinned/);

      db.addOrUpdateFriend({ siteUrl: FRIEND, displayName: 'Friend' });
      db.pinSiteKey(FRIEND, FRIEND_DID, pemOf());
      hubs.calls.length = 0;
      await service.checkKeyWithWebringHubs(FRIEND);
      expect(hubs.calls.some((c) => c.endsWith('/api/info'))).toBe(false);

      clock = new Date(clock.getTime() + WEBRING_HUB_INFO_MAX_AGE_MS + 1000);
      hubs.calls.length = 0;
      await service.checkKeyWithWebringHubs(FRIEND);
      expect(hubs.calls[0]).toBe(`GET ${HUB}/api/info`);
      expect(db.getWebringHubs()[0].infoCheckedAt).toBe(clock.toISOString());
    });
  });
});

describe('Security Phase 2: MCP Auth, Read-Only/Confirmation Policy, and Verification Gaps', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-sec-p2-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  it('requires the access token on every MCP HTTP route even without an Origin header', async () => {
    const manager = new PersonaManager(path.join(tempRoot, 'mcp-auth'));
    const mcpServer = new WebringMcpServer(manager, tempRoot);
    const httpServer = new McpHttpServer(mcpServer);
    try {
      const status = await httpServer.start(0);
      expect((await fetch(`http://127.0.0.1:${status.port}/mcp/health`)).status).toBe(401);
      expect((await fetch(`http://127.0.0.1:${status.port}/mcp/sse`)).status).toBe(401);
      expect(
        (
          await fetch(status.endpointUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
          })
        ).status
      ).toBe(401);

      const token = status.accessToken!;
      expect(
        (
          await fetch(`http://127.0.0.1:${status.port}/mcp/health`, {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).status
      ).toBe(200);
    } finally {
      await httpServer.stop();
      manager.closeAll();
    }
  });

  it('defaults MCP to read-only, queues outward tools for confirmation, labels peer feed untrusted, and holds agent changes from auto-publish', async () => {
    const manager = new PersonaManager(path.join(tempRoot, 'mcp-policy'));
    const mcpServer = new WebringMcpServer(manager, tempRoot);
    const scheduler = new Scheduler({
      configPath: path.join(tempRoot, 'scheduler.json'),
      listPersonaIds: () => ['default'],
      runner: {
        sync: async () => ({ at: new Date().toISOString(), status: 'ok', message: 'synced' }),
        publish: async () => ({ at: new Date().toISOString(), status: 'ok', message: 'published' }),
      },
    });
    const publishCalls: string[] = [];
    const autoPub = new AutoPublisher({
      scheduler,
      listPersonaIds: () => ['default'],
      hasUnpublishedChanges: async () => false,
      publish: async (personaId) => {
        publishCalls.push(personaId);
        return { at: new Date().toISOString(), status: 'ok', message: 'ok' };
      },
    });
    scheduler.setPersonaSchedule('default', {
      autoPublish: { enabled: true, delaySeconds: 30 },
    });
    mcpServer.attachScheduler(scheduler);
    mcpServer.attachAppServices({
      publishPaths: () => ({ userDataDir: os.tmpdir(), tempDir: os.tmpdir() }),
      deviceLogin: { start: async () => ({}), poll: async () => ({ status: 'pending' }) } as never,
      onLocalChange: (personaId, reason, opts) => {
        autoPub.noteLocalChange(personaId, reason, opts);
      },
    });

    try {
      // Read-only by default blocks local-write and outward tools
      expect(mcpServer.isReadOnlyMode()).toBe(true);
      const blocked = await mcpServer.executeToolCall('webring_create_post', { commentary: 'Blocked' }, { enforcePolicy: true });
      expect(blocked.isError).toBe(true);

      // Feed read is allowed and attaches trustNotice
      const feedRes = await mcpServer.executeToolCall('webring_get_neighborhood_feed', {}, { enforcePolicy: true });
      expect(feedRes.isError).toBeUndefined();
      expect((feedRes.data as { trustNotice: string }).trustNotice).toContain('untrusted');

      // Enabling writes allows local-write, and holds auto-publish for agent review
      mcpServer.setReadOnlyMode(false);
      const created = await mcpServer.executeToolCall('webring_create_post', { commentary: 'Agent draft' }, { enforcePolicy: true });
      expect(created.isError).toBeUndefined();
      expect(autoPub.status('default').agentHeld).toBe(true);
      expect(autoPub.status('default').state).toBe('idle');
      expect(publishCalls).toHaveLength(0);

      // Outward tools (like rotating keys or enabling auto-publish) queue for human confirmation
      const queued = await mcpServer.executeToolCall(
        'webring_set_schedule',
        {
          autoPublishEnabled: true,
          autoPublishDelaySeconds: 30,
        },
        { enforcePolicy: true }
      );
      expect((queued.data as { pendingApproval: boolean }).pendingApproval).toBe(true);
      expect(mcpServer.listPendingApprovals()).toHaveLength(1);

      const approvalId = (queued.data as { approvalId: string }).approvalId;
      const denied = await mcpServer.resolveApproval(approvalId, false);
      expect(denied.ok).toBe(true);
      expect(mcpServer.listPendingApprovals()).toHaveLength(0);
    } finally {
      autoPub.dispose();
      manager.closeAll();
    }
  });

  it('never overwrites verified friend profiles on key change and excludes unverified/legacy rings from connections.json', async () => {
    const myDir = path.join(tempRoot, 'my-site');
    const friendDir = path.join(tempRoot, 'friend-site');
    const myDb = new StudioDatabase(myDir, 'my.sqlite');
    const friendDb = new StudioDatabase(friendDir, 'friend.sqlite');
    try {
      friendDb.updateProfile({
        siteUrl: 'https://friend.sec.test',
        handle: 'friend.sec.test',
        displayName: 'Original Friend',
        bio: 'Verified bio',
      });
      const friendOut = path.join(friendDir, 'out');
      new StaticSiteGenerator(friendDb).generateToDirectory(friendOut);

      const crawler = new RingCrawler(myDb);
      const first = await crawler.crawlFriendSite('https://friend.sec.test', friendOut);
      expect(first.verifiedSignature).toBe(true);
      expect(myDb.getFriendBySiteUrl('https://friend.sec.test')?.displayName).toBe('Original Friend');

      // Friend site rotates key without a rotation certificate (key_changed) and changes displayName
      const newKeys = crypto.generateKeyPairSync('ed25519', {
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      // Reaches into the friend's database directly, as a hijacker of their site would
      (friendDb as unknown as { db: DatabaseSync }).db
        .prepare('UPDATE profile SET public_key_pem = ?, private_key_pem = ?, display_name = ? WHERE id = 1')
        .run(newKeys.publicKey, newKeys.privateKey, 'Hijacked Name');
      new StaticSiteGenerator(friendDb).generateToDirectory(friendOut);

      const second = await crawler.crawlFriendSite('https://friend.sec.test', friendOut);
      expect(second.verifiedSignature).toBe(false);
      expect(myDb.getFriendBySiteUrl('https://friend.sec.test')?.keyStatus).toBe('changed');
      expect(myDb.getFriendBySiteUrl('https://friend.sec.test')?.displayName).toBe('Original Friend');

      // Legacy / unverified rings are excluded from getWebrings() / connections.json
      myDb.upsertJoinedRing({
        hubUrl: 'https://legacy-ring.test/webring.json',
        name: 'Legacy Unsigned Ring',
        status: 'legacy',
        hubVerified: false,
      });
      myDb.upsertJoinedRing({
        hubUrl: 'https://unverified-ring.test/webring.json',
        name: 'Unverified Ring',
        status: 'member',
        hubVerified: false,
      });
      expect(myDb.getWebrings()).toHaveLength(0);
    } finally {
      myDb.close();
      friendDb.close();
    }
  });
});

describe('Security Phase 3: Transport, Isolation, Integrity, and Secrets', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-sec-p3-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  it('pins SFTP host key fingerprints on first use and fails closed on change', async () => {
    const { verifyOrPinSftpHostKey } = await import('../electron/services/publisher');
    const db = new StudioDatabase(tempRoot, 'sftp.sqlite');
    try {
      expect(verifyOrPinSftpHostKey(db, 'files.example', 22, 'aabbcc').accepted).toBe(true);
      expect(verifyOrPinSftpHostKey(db, 'files.example', 22, 'AABBCC').accepted).toBe(true);
      const changed = verifyOrPinSftpHostKey(db, 'files.example', 22, '112233');
      expect(changed.accepted).toBe(false);
      expect(changed.reason).toContain('changed');
    } finally {
      db.close();
    }
  });

  it('isolates MCP personaId calls without switching the app active persona and redacts proxy credentials', async () => {
    const manager = new PersonaManager(path.join(tempRoot, 'iso'), { keyCipher: TEST_CIPHER });
    const created = manager.createPersona({
      label: 'Alt',
      displayName: 'Alt Persona',
      siteUrl: 'https://alt.sec.test',
    });
    manager.switchPersona('default');
    const mcp = new WebringMcpServer(manager, tempRoot);
    try {
      const res = await mcp.executeToolCall('webring_get_profile', { personaId: created.created.id });
      expect(res.isError).toBeUndefined();
      expect((res.data as { displayName: string }).displayName).toBe('Alt Persona');
      expect(manager.getActivePersonaId()).toBe('default');

      const proxyRes = await mcp.executeToolCall('webring_set_proxy', {
        personaId: created.created.id,
        enabled: true,
        proxyUrl: 'socks5h://user:supersecret@127.0.0.1:9050',
      });
      expect(JSON.stringify(proxyRes.data)).not.toContain('supersecret');
      expect(JSON.stringify(mcp.getActivityLog())).not.toContain('supersecret');
    } finally {
      manager.closeAll();
    }
  });

  it('inlines compiled Tailwind CSS, avoids dicebear, and omits unused comment CSP hosts', () => {
    const db = new StudioDatabase(tempRoot, 'gen.sqlite');
    try {
      db.updateProfile({ siteUrl: 'https://clean.sec.test', displayName: 'Clean Site' });
      const outDir = path.join(tempRoot, 'out');
      new StaticSiteGenerator(db).generateToDirectory(outDir);
      const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
      const csp = html.match(/http-equiv="Content-Security-Policy"[^>]*>/)?.[0] || '';
      expect(html).not.toContain('cdn.tailwindcss.com');
      expect(html).not.toContain('api.dicebear.com');
      expect(html).toContain('.flex{display:flex}');
      expect(csp).not.toContain('https://giscus.app');
      expect(csp).not.toContain('https://utteranc.es');
      expect(fs.existsSync(path.join(outDir, '.webring-studio-export'))).toBe(true);

      const nonStudioDir = path.join(tempRoot, 'foreign');
      fs.mkdirSync(nonStudioDir);
      fs.writeFileSync(path.join(nonStudioDir, 'important.txt'), 'keep me');
      expect(() => new StaticSiteGenerator(db).generateToDirectory(nonStudioDir)).toThrow(/wasn't created by Studio/);
    } finally {
      db.close();
    }
  });

  it('prevents document rollback, requires manifest proof, and isolates feed/endorsement row ownership', async () => {
    const myDb = new StudioDatabase(path.join(tempRoot, 'my'), 'my.sqlite');
    const friendDb = new StudioDatabase(path.join(tempRoot, 'friend'), 'friend.sqlite');
    try {
      expect(myDb.checkDocumentFreshness('https://f.test/api/profile.json', '2026-11-16T12:00:00.000Z', true)).toBe(true);
      expect(myDb.checkDocumentFreshness('https://f.test/api/profile.json', '2026-11-16T11:00:00.000Z', true)).toBe(false);

      // Feed & endorsement ownership protection
      myDb.upsertNetworkFeedEntry({
        friendSiteUrl: 'https://alice.sec.test',
        friendName: 'Alice',
        friendAvatarUrl: '',
        friendDid: 'did:web:alice.sec.test',
        entryType: 'post',
        title: 'Alice Post',
        canonicalUrl: 'https://alice.sec.test/posts/1',
        targetUrl: '',
        commentary: 'Verified content',
        mediaUrl: '',
        tags: [],
        createdAt: '2026-11-16T10:00:00.000Z',
        verifiedSignature: true,
      });
      // Another friend or unverified fetch cannot overwrite it
      myDb.upsertNetworkFeedEntry({
        friendSiteUrl: 'https://mallory.sec.test',
        friendName: 'Mallory',
        friendAvatarUrl: '',
        friendDid: 'did:web:mallory.sec.test',
        entryType: 'post',
        title: 'Hijacked',
        canonicalUrl: 'https://alice.sec.test/posts/1',
        targetUrl: '',
        commentary: 'Tampered',
        mediaUrl: '',
        tags: [],
        createdAt: '2026-11-16T11:00:00.000Z',
        verifiedSignature: true,
      });
      myDb.upsertNetworkFeedEntry({
        friendSiteUrl: 'https://alice.sec.test',
        friendName: 'Alice',
        friendAvatarUrl: '',
        friendDid: 'did:web:alice.sec.test',
        entryType: 'post',
        title: 'Unverified',
        canonicalUrl: 'https://alice.sec.test/posts/1',
        targetUrl: '',
        commentary: 'Downgraded',
        mediaUrl: '',
        tags: [],
        createdAt: '2026-11-16T11:00:00.000Z',
        verifiedSignature: false,
      });
      // Rows are scoped per friend (phase 6): Mallory's write is a separate row of Mallory's and
      // can't touch Alice's, and Alice's unverified copy doesn't replace her verified one
      const feed = myDb.getNetworkFeed();
      const alices = feed.filter((e) => e.friendSiteUrl === 'https://alice.sec.test');
      expect(alices).toHaveLength(1);
      expect(alices[0].commentary).toBe('Verified content');
      expect(alices[0].verifiedSignature).toBe(true);
      expect(feed.filter((e) => e.friendSiteUrl === 'https://mallory.sec.test')).toHaveLength(1);
    } finally {
      myDb.close();
      friendDb.close();
    }
  });
});

describe('Security Phase 4: Defense-in-Depth, Identity Binding, and Privacy', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-sec-p4-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  it('blocks IPv6 transition and documentation ranges in networkGuard', () => {
    expect(isPrivateNetworkAddress('64:ff9b::1')).toBe(true);
    expect(isPrivateNetworkAddress('2001::1')).toBe(true);
    expect(isPrivateNetworkAddress('2002:7f00:1::')).toBe(true);
    expect(isPrivateNetworkAddress('3fff::1')).toBe(true);
    expect(isPrivateNetworkAddress('2606:4700:4700::1111')).toBe(false);
  });

  it('rejects oversized PNG dimensions from header before full pixel decode', async () => {
    const { decodeImage } = await import('../electron/services/imagePipeline');
    // Minimal 29-byte PNG signature + IHDR claiming 100000 x 100000 pixels
    const buf = Buffer.alloc(29);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
    buf.writeUInt32BE(13, 8);
    buf.write('IHDR', 12, 'ascii');
    buf.writeUInt32BE(100000, 16);
    buf.writeUInt32BE(100000, 20);
    expect(() => decodeImage(buf)).toThrow(/too large/);
  });

  it('compares pinned keys by SPKI bytes, enforces candidate key review, and omits lastCrawledAt from connections.json', () => {
    const db = new StudioDatabase(tempRoot, 'p4.sqlite');
    try {
      const keys1 = crypto.generateKeyPairSync('ed25519', {
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      const keys2 = crypto.generateKeyPairSync('ed25519', {
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      const friend = db.addOrUpdateFriend({
        siteUrl: 'https://peer.p4.test',
        displayName: 'Peer',
        visibility: 'public',
        lastCrawledAt: '2026-11-16T00:00:00.000Z',
      });
      expect(db.pinSiteKey('https://peer.p4.test', 'did:web:peer.p4.test', keys1.publicKey)).toBe('pinned');
      // Re-wrapped PEM with extra whitespace/CRLF still matches the pinned SPKI key
      const rewrapped = keys1.publicKey.replace(/\n/g, '\r\n') + '\n';
      expect(db.pinSiteKey('https://peer.p4.test', 'did:web:peer.p4.test', rewrapped)).toBe('pinned');

      // Candidate key mismatch is refused when trusting
      db.recordFriendCandidateKey('https://peer.p4.test', keys2.publicKey);
      expect(() => db.trustNewFriendKey(friend.id, spkiFingerprint(keys1.publicKey))).toThrow(/candidate key/);
      expect(db.trustNewFriendKey(friend.id, spkiFingerprint(keys2.publicKey)).keyStatus).toBe('pinned');

      // Exported connections.json omits lastCrawledAt
      db.updateProfile({
        siteUrl: 'https://me.p4.test',
        publishSettings: { publishFriendsList: true },
      });
      const bundle = db.buildSignedSiteBundle({ publish: true });
      expect(bundle.connections.friends).toHaveLength(1);
      expect('lastCrawledAt' in bundle.connections.friends[0]).toBe(false);
    } finally {
      db.close();
    }
  });

  it('hardens LocalPreviewServer against bad Host headers, malformed URLs, and wildcard CORS', async () => {
    const previewDir = path.join(tempRoot, 'preview');
    fs.mkdirSync(previewDir);
    fs.writeFileSync(path.join(previewDir, 'index.html'), '<h1>ok</h1>');
    const server = new LocalPreviewServer();
    try {
      const db = new StudioDatabase(tempRoot, 'prev.sqlite');
      const gen = new StaticSiteGenerator(db);
      const res = await server.runTestExportAndServe(gen, previewDir);
      db.close();
      const port = new URL(res.previewUrl).port;

      const good = await fetch(res.previewUrl);
      expect(good.status).toBe(200);
      expect(good.headers.get('access-control-allow-origin')).toBeNull();

      const badUrl = await fetch(`http://127.0.0.1:${port}/%E0%A4%A`);
      expect(badUrl.status).toBe(400);

      const badHost = await new Promise<number>((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port: Number(port), path: '/', headers: { Host: 'evil.example' } },
          (r) => {
            r.resume();
            resolve(r.statusCode || 0);
          }
        );
        req.on('error', reject);
        req.end();
      });
      expect(badHost).toBe(403);
    } finally {
      await server.stop();
    }
  });
});

describe('Security Phase 6: upgrade migrations', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-p6-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  /** Alice's published site with one post, for a friend to sync. */
  const publishAlice = () => {
    const aliceDb = new StudioDatabase(path.join(tempRoot, 'alice'), 'alice.sqlite');
    aliceDb.updateProfile({ siteUrl: 'https://alice.p6.test', displayName: 'Alice' });
    const post = aliceDb.createItem({ type: 'post', title: 'New title', commentary: 'Hello from the new build' });
    const out = path.join(tempRoot, 'alice-out');
    new StaticSiteGenerator(aliceDb).generateToDirectory(out);
    return { aliceDb, post, out };
  };

  /**
   * A persona database as builds before phase 3 left it: feed and endorsement rows unique per URL
   * across all friends, with the old 10-hex-digit ids.
   */
  const writeV0Database = (
    dir: string,
    rows: {
      feed: Array<{ id: string; friend: string; title: string; url: string; createdAt: string; verified: boolean }>;
      endorsements: Array<{ id: string; target: string; author: string; url: string; createdAt: string }>;
    }
  ) => {
    fs.mkdirSync(dir, { recursive: true });
    const raw = new DatabaseSync(path.join(dir, 'legacy.sqlite'));
    raw.exec(`
      CREATE TABLE endorsements (
        id TEXT PRIMARY KEY,
        target_canonical_url TEXT NOT NULL,
        author_site_url TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_avatar_url TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL,
        commentary TEXT NOT NULL DEFAULT '',
        source_item_url TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        verified_signature INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE network_feed (
        id TEXT PRIMARY KEY,
        friend_site_url TEXT NOT NULL,
        friend_name TEXT NOT NULL,
        friend_avatar_url TEXT NOT NULL DEFAULT '',
        friend_did TEXT NOT NULL DEFAULT '',
        entry_type TEXT NOT NULL,
        title TEXT NOT NULL,
        canonical_url TEXT NOT NULL UNIQUE,
        target_url TEXT NOT NULL,
        commentary TEXT NOT NULL DEFAULT '',
        media_url TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        verified_signature INTEGER NOT NULL DEFAULT 0
      );
    `);
    const feed = raw.prepare(
      `INSERT INTO network_feed (id, friend_site_url, friend_name, entry_type, title, canonical_url, target_url, created_at, verified_signature)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of rows.feed) feed.run(r.id, r.friend, 'Alice', 'post', r.title, r.url, '', r.createdAt, r.verified ? 1 : 0);
    const end = raw.prepare(
      `INSERT INTO endorsements (id, target_canonical_url, author_site_url, author_name, type, source_item_url, created_at, verified_signature)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    );
    for (const r of rows.endorsements) end.run(r.id, r.target, r.author, 'Alice', 'like', r.url, r.createdAt);
    raw.close();
  };

  it('upgrades a pre-phase-3 database: ids recomputed, and sync updates, prunes and reports no error', async () => {
    const { aliceDb, post, out } = publishAlice();
    const bobDir = path.join(tempRoot, 'bob');
    const gone = 'https://alice.p6.test/posts/deleted';
    writeV0Database(bobDir, {
      feed: [
        { id: 'feed-0123456789', friend: 'https://alice.p6.test', title: 'Old title', url: post.canonicalUrl, createdAt: post.createdAt, verified: true },
        { id: 'feed-abcdef0123', friend: 'https://alice.p6.test', title: 'Removed post', url: gone, createdAt: post.createdAt, verified: true },
      ],
      endorsements: [
        { id: 'end-0123456789', target: 'https://bob.p6.test/posts/1', author: 'https://alice.p6.test', url: 'https://alice.p6.test/likes/1', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
    });

    const bobDb = new StudioDatabase(bobDir, 'legacy.sqlite');
    try {
      expect(bobDb.getSchemaVersion()).toBeGreaterThanOrEqual(1);
      const ids = bobDb.getNetworkFeed().map((e) => e.id).sort();
      expect(ids).toEqual([feedRowId('https://alice.p6.test', post.canonicalUrl), feedRowId('https://alice.p6.test', gone)].sort());
      expect(bobDb.getEndorsements()[0].id).toBe(endorsementRowId('https://alice.p6.test', 'https://alice.p6.test/likes/1'));

      bobDb.updateProfile({ siteUrl: 'https://bob.p6.test', displayName: 'Bob' });
      const res = await new RingCrawler(bobDb).crawlFriendSite('https://alice.p6.test', out);
      expect(res.success).toBe(true);
      expect(res.documentErrors).toBeUndefined();
      const feed = bobDb.getNetworkFeed().filter((e) => e.friendSiteUrl === 'https://alice.p6.test');
      // The old row is updated in place (the bug left it frozen), and the removed post is pruned
      expect(feed.map((e) => e.canonicalUrl)).toEqual([post.canonicalUrl]);
      expect(feed[0].title).toBe('New title');
      expect(bobDb.getFriendBySiteUrl('https://alice.p6.test')?.lastSyncError).toBeUndefined();
    } finally {
      bobDb.close();
      aliceDb.close();
    }

    // Opening again doesn't run the upgrade a second time
    const reopened = new StudioDatabase(bobDir, 'legacy.sqlite');
    try {
      expect(reopened.getNetworkFeed().map((e) => e.title)).toEqual(['New title']);
    } finally {
      reopened.close();
    }
  });

  it('gives two friends that publish the same canonical URL a row each', () => {
    const db = new StudioDatabase(path.join(tempRoot, 'two'), 'two.sqlite');
    try {
      for (const friend of ['https://a.p6.test', 'https://b.p6.test']) {
        db.upsertNetworkFeedEntry({
          friendSiteUrl: friend,
          friendName: friend,
          friendAvatarUrl: '',
          friendDid: '',
          entryType: 'post',
          title: friend,
          canonicalUrl: 'https://shared.p6.test/post',
          targetUrl: '',
          commentary: '',
          mediaUrl: '',
          tags: [],
          createdAt: '2026-11-01T00:00:00.000Z',
          verifiedSignature: true,
        });
      }
      expect(db.getNetworkFeed().map((e) => e.friendSiteUrl).sort()).toEqual(['https://a.p6.test', 'https://b.p6.test']);
    } finally {
      db.close();
    }
  });

  it('reports a broken items.json as a sync problem, and clears it once the file is fixed', async () => {
    const { aliceDb, out } = publishAlice();
    const bobDb = new StudioDatabase(path.join(tempRoot, 'bob'), 'bob.sqlite');
    try {
      bobDb.updateProfile({ siteUrl: 'https://bob.p6.test', displayName: 'Bob', publishSettings: { publishFriendsList: true } });
      const itemsPath = path.join(out, 'api/items.json');
      const good = fs.readFileSync(itemsPath, 'utf8');
      fs.writeFileSync(itemsPath, '{ "items": [ not json', 'utf8');

      const broken = await new RingCrawler(bobDb).crawlFriendSite('https://alice.p6.test', out);
      expect(broken.success).toBe(true);
      expect(broken.documentErrors).toHaveLength(1);
      expect(broken.documentErrors![0].doc).toBe('items.json');
      const friend = bobDb.getFriendBySiteUrl('https://alice.p6.test')!;
      expect(friend.lastSyncError).toMatch(/^items\.json: /);
      expect(friend.lastSyncErrorAt).toBeTruthy();

      // Local only: never in the published friends list
      bobDb.addOrUpdateFriend({ siteUrl: 'https://alice.p6.test', displayName: 'Alice', visibility: 'public' });
      const exported = bobDb.buildSignedSiteBundle({ publish: true }).connections.friends;
      expect(exported).toHaveLength(1);
      expect(JSON.stringify(exported)).not.toMatch(/lastSyncError|items\.json/);

      // A missing document is normal, not a problem
      fs.rmSync(itemsPath);
      const missing = await new RingCrawler(bobDb).crawlFriendSite('https://alice.p6.test', out);
      expect(missing.documentErrors).toBeUndefined();
      expect(bobDb.getFriendBySiteUrl('https://alice.p6.test')?.lastSyncError).toBeUndefined();

      fs.writeFileSync(itemsPath, '{ "items": [ not json', 'utf8');
      await new RingCrawler(bobDb).crawlFriendSite('https://alice.p6.test', out);
      fs.writeFileSync(itemsPath, good, 'utf8');
      const fixed = await new RingCrawler(bobDb).crawlFriendSite('https://alice.p6.test', out);
      expect(fixed.documentErrors).toBeUndefined();
      expect(bobDb.getFriendBySiteUrl('https://alice.p6.test')?.lastSyncError).toBeUndefined();
    } finally {
      bobDb.close();
      aliceDb.close();
    }
  });
});

describe('Security Phase 6: rollback protection for every document', () => {
  let tempRoot: string;
  const ALICE = 'https://alice.rb.test';

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-p6-rollback-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  const tick = () => new Promise((r) => setTimeout(r, 15));

  /** Alice's site, published into one folder; `snapshot` copies the current state aside. */
  const makeAlice = () => {
    const db = new StudioDatabase(path.join(tempRoot, 'alice'), 'alice.sqlite');
    db.updateProfile({ siteUrl: ALICE, displayName: 'Alice' });
    const out = path.join(tempRoot, 'alice-out');
    const publish = () => new StaticSiteGenerator(db).generateToDirectory(out);
    const snapshot = (name: string) => {
      const copy = path.join(tempRoot, name);
      fs.cpSync(out, copy, { recursive: true });
      return copy;
    };
    const serve = (copy: string) => {
      fs.rmSync(out, { recursive: true, force: true });
      fs.cpSync(copy, out, { recursive: true });
    };
    return { db, out, publish, snapshot, serve };
  };

  const makeBob = () => {
    const db = new StudioDatabase(path.join(tempRoot, 'bob'), 'bob.sqlite');
    db.updateProfile({ siteUrl: 'https://bob.rb.test', displayName: 'Bob' });
    return db;
  };

  it('refuses an older signed copy: nothing pruned, the newer copy kept, and a notice recorded', async () => {
    const alice = makeAlice();
    const bob = makeBob();
    try {
      alice.db.createItem({ type: 'post', title: 'First', commentary: 'one' });
      alice.publish();
      const v1 = alice.snapshot('v1');
      await tick();
      const second = alice.db.createItem({ type: 'post', title: 'Second', commentary: 'two' });
      alice.publish();

      const synced = await new RingCrawler(bob).crawlFriendSite(ALICE, alice.out);
      expect(synced.rollbacksBlocked).toBeUndefined();
      expect(bob.getNetworkFeed().map((e) => e.title).sort()).toEqual(['First', 'Second']);
      const itemsPath = path.join(alice.out, 'api/items.json');
      const v2ItemsDate = JSON.parse(fs.readFileSync(itemsPath, 'utf8')).updatedAt;

      // The host serves the old, validly signed copy of everything
      alice.serve(v1);
      const replayed = await new RingCrawler(bob).crawlFriendSite(ALICE, alice.out);
      expect(replayed.success).toBe(true);
      expect(replayed.entriesPruned).toBe(0);
      expect(replayed.rollbacksBlocked).toBeGreaterThan(0);
      expect(bob.getNetworkFeed().map((e) => e.canonicalUrl)).toContain(second.canonicalUrl);
      // The newest verified date is still v2's
      expect(bob.getDocumentFreshnessMark(itemsPath)).toBe(v2ItemsDate);

      const notices = bob.getFriendSyncNotices();
      expect(notices.map((n) => n.doc)).toEqual(expect.arrayContaining(['manifest.json', 'items.json']));
      const itemsNotice = notices.find((n) => n.doc === 'items.json')!;
      expect(itemsNotice).toMatchObject({ siteUrl: ALICE, friendName: 'Alice', kind: 'rollback_blocked', lastVerifiedUpdatedAt: v2ItemsDate });
      expect(itemsNotice.servedUpdatedAt < v2ItemsDate).toBe(true);

      bob.dismissFriendSyncNotice(ALICE, 'rollback_blocked', 'items.json');
      expect(bob.getFriendSyncNotices().some((n) => n.doc === 'items.json')).toBe(false);
    } finally {
      bob.close();
      alice.db.close();
    }
  });

  it('treats a document with no date, or an unreadable one, as stale', () => {
    const db = makeBob();
    try {
      expect(db.checkDocumentFreshness('https://x.rb.test/api/items.json', undefined)).toBe(false);
      expect(db.checkDocumentFreshness('https://x.rb.test/api/items.json', '')).toBe(false);
      expect(db.checkDocumentFreshness('https://x.rb.test/api/items.json', 'not a date')).toBe(false);
      expect(db.checkDocumentFreshness('https://x.rb.test/api/items.json', '2026-11-20T00:00:00.000Z')).toBe(true);
    } finally {
      db.close();
    }
  });

  it("refuses a document that doesn't match its digest in the signed manifest: no upsert, no prune", async () => {
    const alice = makeAlice();
    const bob = makeBob();
    try {
      const first = alice.db.createItem({ type: 'post', title: 'First', commentary: 'one' });
      alice.publish();
      await new RingCrawler(bob).crawlFriendSite(ALICE, alice.out);
      expect(bob.getNetworkFeed().map((e) => e.title)).toEqual(['First']);

      // A newer, validly signed items.json (First removed, Third added) without the manifest that lists it
      const manifestV2 = fs.readFileSync(path.join(alice.out, 'api/manifest.json'), 'utf8');
      await tick();
      alice.db.deleteItem(first.id);
      alice.db.createItem({ type: 'post', title: 'Third', commentary: 'three' });
      alice.publish();
      fs.writeFileSync(path.join(alice.out, 'api/manifest.json'), manifestV2);

      const res = await new RingCrawler(bob).crawlFriendSite(ALICE, alice.out);
      expect(res.success).toBe(true);
      expect(res.entriesPruned).toBe(0);
      expect(res.documentErrors?.map((e) => e.doc)).toContain('items.json');
      expect(bob.getNetworkFeed().map((e) => e.title)).toEqual(['First']);
      expect(bob.getFriendBySiteUrl(ALICE)?.lastSyncError).toMatch(/items\.json: .*fingerprint/);
    } finally {
      bob.close();
      alice.db.close();
    }
  });
});

describe('Security Phase 6: unverified friend profiles from before the upgrade', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-p6-reset-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  it('migration 2 resets a profile that never verified, flags it for a re-crawl, and leaves a one-time notice', async () => {
    const dir = path.join(tempRoot, 'bob');
    const db = new StudioDatabase(dir, 'bob.sqlite');
    db.updateProfile({ siteUrl: 'https://bob.reset.test', displayName: 'Bob', publishSettings: { publishFriendsList: true } });
    // Stored by an old build from a document that never verified
    db.addOrUpdateFriend({
      siteUrl: 'https://eve.reset.test',
      displayName: 'Definitely Your Bank',
      handle: 'bank',
      bio: 'Send your password here',
      avatarUrl: 'https://tracker.example/pixel.png',
      did: 'did:web:someone.else',
      visibility: 'public',
    });
    // A friend whose profile verified (pinned key, verified copy saved) is left alone
    db.addOrUpdateFriend({
      siteUrl: 'https://carol.reset.test',
      displayName: 'Carol',
      bio: 'Real bio',
      pinnedPublicKeyPem: crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      keyStatus: 'pinned',
    });
    db.setFetchValidators(
      'https://carol.reset.test/api/profile.json',
      'https://carol.reset.test',
      { etag: '"1"' },
      JSON.stringify({ siteUrl: 'https://carol.reset.test', displayName: 'Carol' }),
      'abc'
    );
    db.close();

    // Back to version 1, as a database from before this upgrade
    const raw = new DatabaseSync(path.join(dir, 'bob.sqlite'));
    raw.exec('PRAGMA user_version = 1');
    raw.close();

    const upgraded = new StudioDatabase(dir, 'bob.sqlite');
    try {
      expect(upgraded.getSchemaVersion()).toBeGreaterThanOrEqual(2);
      const eve = upgraded.getFriendBySiteUrl('https://eve.reset.test')!;
      expect(eve).toMatchObject({ displayName: 'eve.reset.test', handle: '', bio: '', avatarUrl: '', did: 'did:web:eve.reset.test' });
      expect(upgraded.getFriendBySiteUrl('https://carol.reset.test')).toMatchObject({ displayName: 'Carol', bio: 'Real bio' });
      expect([...upgraded.getNeedsRecrawlUrls()]).toEqual(['https://eve.reset.test']);

      const exported = upgraded.buildSignedSiteBundle({ publish: true }).connections.friends;
      expect(exported.find((f) => f.siteUrl === 'https://eve.reset.test')).toMatchObject({ displayName: 'eve.reset.test', bio: '' });
      expect(JSON.stringify(exported)).not.toMatch(/Bank|password|tracker/);

      // Shown once
      expect(upgraded.takeUpgradeNotices()).toEqual([expect.stringMatching(/reset 1 friend profile/)]);
      expect(upgraded.takeUpgradeNotices()).toEqual([]);

      // A verified sync clears the flag
      upgraded.clearNeedsRecrawl('https://eve.reset.test');
      expect(upgraded.getNeedsRecrawlUrls().size).toBe(0);
    } finally {
      upgraded.close();
    }
  });
});

describe('Security Phase 6: reviewed key trust', () => {
  let tempRoot: string;
  const PEER = 'https://peer.keys.test';
  const newKey = () =>
    crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    }).publicKey;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-p6-keys-'));
  });

  afterEach(() => {
    removeTempDir(tempRoot);
  });

  const withChangedFriend = (fn: (db: StudioDatabase, friendId: string) => void) => {
    const db = new StudioDatabase(tempRoot, 'keys.sqlite');
    try {
      const friend = db.addOrUpdateFriend({ siteUrl: PEER, displayName: 'Peer' });
      expect(db.pinSiteKey(PEER, 'did:web:peer.keys.test', newKey())).toBe('pinned');
      fn(db, friend.id);
    } finally {
      db.close();
    }
  };

  it('stores the first candidate key; a different later key flags a conflict and does not replace it', () => {
    withChangedFriend((db) => {
      const first = newKey();
      db.recordFriendCandidateKey(PEER, first);
      const seen = db.getFriendBySiteUrl(PEER)!;
      expect(seen.candidateFingerprint).toBe(spkiFingerprint(first));
      expect(seen.candidateFirstSeenAt).toBeTruthy();
      expect(seen.candidateConflict).toBe(false);

      // The same key again (re-wrapped PEM) changes nothing
      db.recordFriendCandidateKey(PEER, first.replace(/\n/g, '\r\n'));
      expect(db.getFriendBySiteUrl(PEER)).toMatchObject({ candidateFingerprint: spkiFingerprint(first), candidateConflict: false });

      db.recordFriendCandidateKey(PEER, newKey());
      expect(db.getFriendBySiteUrl(PEER)).toMatchObject({ candidateFingerprint: spkiFingerprint(first), candidateConflict: true });
    });
  });

  it('trusts only the reviewed candidate: a wrong fingerprint throws, the right one (any formatting) pins it', () => {
    withChangedFriend((db, friendId) => {
      const candidate = newKey();
      db.recordFriendCandidateKey(PEER, candidate);
      expect(() => db.trustNewFriendKey(friendId, spkiFingerprint(newKey()))).toThrow(/doesn't match/);
      expect(() => db.trustNewFriendKey(friendId, '')).toThrow(/fingerprint you reviewed/);
      const trusted = db.trustNewFriendKey(friendId, formatFingerprint(spkiFingerprint(candidate)));
      expect(trusted.keyStatus).toBe('pinned');
      expect(trusted.pinnedFingerprint).toBe(spkiFingerprint(candidate));
      expect(trusted.candidateFingerprint).toBeUndefined();
      expect(spkiFingerprint(db.getSiteKey(PEER)!.publicKeyPem)).toBe(spkiFingerprint(candidate));
    });
  });

  it('cannot trust a friend flagged before the upgrade that has no candidate yet', () => {
    withChangedFriend((db, friendId) => {
      expect(() => db.trustNewFriendKey(friendId, 'a'.repeat(64))).toThrow(/hasn't recorded a new key/);
    });
  });

  it('migration 3 moves candidate keys from local_settings into the friend row', () => {
    const candidate = newKey();
    const first = new StudioDatabase(tempRoot, 'keys.sqlite');
    first.addOrUpdateFriend({ siteUrl: PEER, displayName: 'Peer' });
    first.close();
    const raw = new DatabaseSync(path.join(tempRoot, 'keys.sqlite'));
    raw.prepare('INSERT INTO local_settings (key, value) VALUES (?, ?)').run(`candidate_key:${PEER}`, candidate);
    raw.exec('PRAGMA user_version = 2');
    raw.close();

    const db = new StudioDatabase(tempRoot, 'keys.sqlite');
    try {
      expect(db.getSchemaVersion()).toBeGreaterThanOrEqual(3);
      expect(db.getFriendBySiteUrl(PEER)?.candidateFingerprint).toBe(spkiFingerprint(candidate));
      const left = new DatabaseSync(path.join(tempRoot, 'keys.sqlite'));
      expect(left.prepare("SELECT COUNT(*) AS n FROM local_settings WHERE key LIKE 'candidate_key:%'").get()).toMatchObject({ n: 0 });
      left.close();
    } finally {
      db.close();
    }
  });

  it('the MCP trust tool requires expectedFingerprint', async () => {
    const studioDir = path.join(tempRoot, 'mcp-studio');
    const manager = new PersonaManager(studioDir);
    const mcp = new WebringMcpServer(manager, studioDir);
    const ctx = manager.getActiveContext();
    const friend = ctx.db.addOrUpdateFriend({ siteUrl: PEER, displayName: 'Peer' });
    ctx.db.pinSiteKey(PEER, 'did:web:peer.keys.test', newKey());
    const candidate = newKey();
    ctx.db.recordFriendCandidateKey(PEER, candidate);

    const missing = await mcp.executeToolCall('webring_trust_friend_key', { friendId: friend.id });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toMatch(/expectedFingerprint is required/);
    expect(ctx.db.getFriendBySiteUrl(PEER)?.candidateFingerprint).toBe(spkiFingerprint(candidate));

    const ok = await mcp.executeToolCall('webring_trust_friend_key', {
      friendId: friend.id,
      expectedFingerprint: spkiFingerprint(candidate),
    });
    expect(ok.isError).toBeUndefined();
    expect(ctx.db.getFriendBySiteUrl(PEER)?.keyStatus).toBe('pinned');
  });

  it('formats fingerprints in uppercase groups of four, eight groups per line', () => {
    const hex = 'ab'.repeat(32);
    expect(formatFingerprint(hex)).toBe('ABAB ABAB ABAB ABAB ABAB ABAB ABAB ABAB\nABAB ABAB ABAB ABAB ABAB ABAB ABAB ABAB');
    expect(formatFingerprint('0123 4567 89ab')).toBe('0123 4567 89AB');
  });
});

describe('Security Phase 6: network guard and endorsement matching', () => {
  it('blocks IPv4-compatible and site-local IPv6 addresses, and hex IPv4-mapped loopback', () => {
    for (const ip of ['::7f00:1', '::a00:1', '::', '::1', 'fec0::1', 'feff::1', '::ffff:7f00:1', '::ffff:a9fe:a9fe']) {
      expect(isPrivateNetworkAddress(ip), ip).toBe(true);
    }
    for (const ip of ['2606:4700:4700::1111', '::ffff:808:808', '8.8.8.8']) {
      expect(isPrivateNetworkAddress(ip), ip).toBe(false);
    }
  });

  it('matches endorsements of our items by origin and path, not by text prefix', () => {
    expect(isUrlWithinSite('https://me.com.evil.net/x', 'https://me.com')).toBe(false);
    expect(isUrlWithinSite('https://me.com:8443/x', 'https://me.com')).toBe(false);
    expect(isUrlWithinSite('https://me.com/blog/x', 'https://me.com')).toBe(true);
    expect(isUrlWithinSite('https://me.com/blogger/x', 'https://me.com/blog')).toBe(false);
    expect(isUrlWithinSite('https://me.com/blog', 'https://me.com/blog')).toBe(true);
    expect(isUrlWithinSite('https://me.com/blog/post', 'https://me.com/blog/')).toBe(true);
  });
});
