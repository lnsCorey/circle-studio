import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { StudioDatabase, ToolPageRecord } from '../db/database';
import { buildActivityPubActor, buildWebFingerDocument } from './activityPubBridge';
import { MediaLibrary } from './mediaLibrary';
import { makeFaviconImages, makeOgCoverImage, OG_CARD_HEIGHT, OG_CARD_WIDTH } from './imagePipeline';
import { ensureCachedTextOgCard, textOgCardHash, TextOgCardInput } from './ogCardRenderer';
import { markdownToPlainText, renderMarkdown } from '../../src/shared/markdown';
import { stripAnnotationsFromMarkdown } from '../../src/shared/annotations';
import { formatRelativeTime } from '../../src/shared/relativeTime';
import { AVATAR_PAGE_SCRIPT } from '../../src/shared/avatar';
import { renderTemplatePage, TEMPLATE_CONFIG, TEMPLATE_CSS, templateBodyClasses } from './siteTemplates';
import { ENHANCEMENTS_CSS, installPageEnhancements } from './pageEnhancements';
import {
  Appearance,
  CompleteSiteBundle,
  DEFAULT_LAYOUT,
  isValidAdSlotId,
  isValidGa4MeasurementId,
  isPlaceholderSiteUrl,
  normalizeAdSensePublisherId,
  ProfileThemeSchema,
  SharedItem,
  albumPagePath,
  buildPostAbsolutePageUrl,
  buildPostSlug,
  postPagePath,
  postPageUrl,
  WebringHubDocument,
  WEBRING_SCHEMA_VERSION,
} from '../../src/shared/schema';

export interface GeneratedSiteResult {
  outputDir: string;
  filesWritten: string[];
  bundle: CompleteSiteBundle;
  /** Media Library files a photo refers to but that are missing from the library folder. */
  missingMedia: string[];
}

/**
 * Generates the complete static website directory containing:
 * - /.well-known/did.json (W3C / ATProto identity & public key)
 * - /api/manifest.json
 * - /api/profile.json
 * - /api/albums.json
 * - /api/items.json
 * - /api/connections.json
 * - /api/rings/<slug>.json + /rings/<slug>/index.html (signed ring file, the "hub", and directory page per hosted ring)
 * - /index.html (Standalone interactive profile site powered by the JSON files)
 */
export class StaticSiteGenerator {
  constructor(private db: StudioDatabase, private mediaStoreDir?: string) {}

  /** The persona database this generator publishes from (used by the publisher's ledger). */
  public get database(): StudioDatabase {
    return this.db;
  }

  /**
   * Remembers that this bundle actually went live (local export or upload), so the studio can
   * show when the public snapshot was taken. Test previews don't call this.
   */
  public recordPublished(bundle: CompleteSiteBundle): void {
    this.db.recordPublishedDocuments(bundle);
    // The snapshot time is when this went live; the manifest's updatedAt is when content last changed
    this.db.recordPublished(
      new Date().toISOString(),
      {
        ...bundle.manifest.stats,
        endorsementCount: bundle.connections.endorsements.length,
      },
      this.contentFingerprint(bundle)
    );
  }

  /**
   * A hash of what the published site would contain, ignoring things that change on every build
   * (timestamps and signatures). Equal fingerprints mean publishing again would change nothing,
   * which lets scheduled publishes skip. Covers the bundle, hosted ring hubs and media files.
   */
  public contentFingerprint(bundle: CompleteSiteBundle = this.db.buildSignedSiteBundle({ publish: true })): string {
    const stripVolatile = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(stripVolatile);
      if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(value as Record<string, unknown>).sort()) {
          if (key === 'updatedAt' || key === 'proof') continue;
          out[key] = stripVolatile((value as Record<string, unknown>)[key]);
        }
        return out;
      }
      return value;
    };
    const media = this.localMediaFiles().map(({ url, file }) => {
      const stat = file && fs.existsSync(file) ? fs.statSync(file) : null;
      return stat ? `${url}:${stat.size}:${Math.floor(stat.mtimeMs)}` : `${url}:missing`;
    });
    const hubs = this.db.buildSignedHubDocuments().map(({ ring, doc }) => ({ path: ring.hubPath, doc }));
    const communityBars = this.getPublicWebringCommunities().map((h) => ({ url: h.url, title: h.title }));
    const publishLlmsTxt = Boolean(this.db.getProfile().publishSettings.publishLlmsTxt);
    const toolPages = this.db.listToolPages().map((p) => ({ slug: p.slug, title: p.title, markdown: p.markdown }));
    // The manifest's document fingerprints cover timestamps too; the documents themselves are hashed here
    const { documents: _documents, ...manifest } = bundle.manifest;
    return crypto
      .createHash('sha256')
      .update(
        JSON.stringify(
          stripVolatile({ bundle: { ...bundle, manifest }, hubs, communityBars, publishLlmsTxt, toolPages, media })
        )
      )
      .digest('hex');
  }

  public generateToDirectory(outputDir: string): GeneratedSiteResult {
    const bundle = this.db.buildSignedSiteBundle({ publish: true });
    const filesWritten: string[] = [];

    const wellKnownDir = path.join(outputDir, '.well-known');
    const apiDir = path.join(outputDir, 'api');
    const mediaOutDir = path.join(outputDir, 'media');

    // Only an empty folder or one Studio exported to (its marker) is written into; a lock token
    // narrows the gap between checking the folder and writing to it
    const lockPath = claimExportFolder(outputDir, this.db.getProfile().publishSettings.exportPath);
    try {
      return this.writeSite(outputDir, bundle, filesWritten, wellKnownDir, apiDir, mediaOutDir);
    } finally {
      if (lockPath) fs.rmSync(lockPath, { force: true });
    }
  }

  private writeSite(
    outputDir: string,
    bundle: ReturnType<StudioDatabase['buildSignedSiteBundle']>,
    filesWritten: string[],
    wellKnownDir: string,
    apiDir: string,
    mediaOutDir: string
  ): GeneratedSiteResult {
    fs.mkdirSync(wellKnownDir, { recursive: true });
    fs.mkdirSync(apiDir, { recursive: true });
    fs.mkdirSync(mediaOutDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, EXPORT_MARKER), 'webring-studio export\n', 'utf8');
    // The marker's old name, from earlier builds
    fs.rmSync(path.join(outputDir, '.webring-studio'), { force: true });

    const writeJson = (relPath: string, data: unknown) => {
      const fullPath = safeOutputPath(outputDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, JSON.stringify(data, null, 2), 'utf8');
      filesWritten.push(relPath);
    };

    // 1. Write standardized JSON endpoints (both /.well-known/did.json for root domains and /did.json for subpath did:web resolution)
    writeJson('.well-known/did.json', bundle.didDocument);
    writeJson('did.json', bundle.didDocument);
    writeJson('api/manifest.json', bundle.manifest);
    writeJson('api/profile.json', bundle.profile);
    writeJson('api/albums.json', bundle.albums);
    writeJson('api/items.json', bundle.items);

    // Phase E2: Emit static ActivityPub Actor & WebFinger metadata when ActivityPub is enabled
    const apSettings = this.db.getActivityPubFederationSettings({ includeSecret: false });
    if (apSettings.enabled && apSettings.rsaPublicKeyPem && apSettings.inboxUrl && bundle.profile.siteUrl) {
      writeJson(
        'api/actor.json',
        buildActivityPubActor({
          siteUrl: bundle.profile.siteUrl,
          handle: apSettings.handle || bundle.profile.handle || 'member',
          displayName: bundle.profile.displayName,
          bio: bundle.profile.bio,
          avatarUrl: bundle.profile.avatarUrl,
          rsaPublicKeyPem: apSettings.rsaPublicKeyPem,
          inboxUrl: apSettings.inboxUrl,
        })
      );
      try {
        writeJson(
          'api/webfinger.json',
          buildWebFingerDocument({
            siteUrl: bundle.profile.siteUrl,
            handle: apSettings.handle || bundle.profile.handle || 'member',
          })
        );
      } catch {
        // Ignore invalid/placeholder siteUrl during initial preview
      }
    }
    // Older items, by month (items.json lists them in `archive`); stale months are dropped locally
    const archiveDir = path.join(outputDir, 'api', 'archive');
    if (fs.existsSync(archiveDir)) fs.rmSync(archiveDir, { recursive: true, force: true });
    for (const { path: archivePath, doc } of bundle.archives || []) writeJson(archivePath, doc);
    writeJson('api/connections.json', bundle.connections);
    const friendsFeedPath = path.join(outputDir, 'api/friends-feed.enc.json');
    if (bundle.friendsFeed) {
      writeJson('api/friends-feed.enc.json', bundle.friendsFeed);
    } else if (fs.existsSync(friendsFeedPath)) {
      fs.rmSync(friendsFeedPath, { force: true });
    }

    // 1b. Optional static /llms.txt public knowledge index (strictly public artifacts only; never private notes/friends)
    const llmsTxtPath = path.join(outputDir, 'llms.txt');
    if (this.db.getProfile().publishSettings.publishLlmsTxt) {
      fs.writeFileSync(llmsTxtPath, this.buildLlmsTxt(bundle), 'utf8');
      filesWritten.push('llms.txt');
    } else if (fs.existsSync(llmsTxtPath)) {
      fs.rmSync(llmsTxtPath, { force: true });
    }

    // 2. Hosted rings: a signed hub JSON (what members' Studios and visitors' Prev/Next read) and a
    // script-free directory page. Closed rings are still written so members learn they closed.
    const hubDocs = this.db.buildSignedHubDocuments();
    for (const { ring, doc } of hubDocs) {
      writeJson(ring.hubPath, doc);
      const directoryFile = safeOutputPath(outputDir, ring.directoryPath);
      fs.mkdirSync(path.dirname(directoryFile), { recursive: true });
      fs.writeFileSync(directoryFile, buildRingDirectoryHtml(doc, ringPageStyleFor(bundle.profile)), 'utf8');
      filesWritten.push(ring.directoryPath);
      writeJson(path.posix.join(path.posix.dirname(ring.directoryPath), 'ring.json'), ringPagePointer(doc));
    }
    // The pre-redesign hub lived here; drop a stale local copy unless a hosted ring now owns the path
    const legacyHubPath = path.join(outputDir, 'api/webring-hub.json');
    if (!hubDocs.some(({ ring }) => ring.hubPath === 'api/webring-hub.json') && fs.existsSync(legacyHubPath)) {
      fs.rmSync(legacyHubPath, { force: true });
    }

    // 2b. Toolsmith static Markdown subpages (/pages/<slug>/index.html): script-free, strict CSP
    const pagesDir = path.join(outputDir, 'pages');
    if (fs.existsSync(pagesDir)) fs.rmSync(pagesDir, { recursive: true, force: true });
    const toolPages = this.db.listToolPages();
    const pageStyle = ringPageStyleFor(bundle.profile);
    for (const toolPage of toolPages) {
      if (!/^[a-z0-9_-]{1,64}$/.test(toolPage.slug)) continue;
      const relPagePath = `pages/${toolPage.slug}/index.html`;
      const pageFile = safeOutputPath(outputDir, relPagePath);
      fs.mkdirSync(path.dirname(pageFile), { recursive: true });
      fs.writeFileSync(
        pageFile,
        buildToolPageHtml(toolPage, {
          displayName: bundle.profile.displayName,
          siteUrl: bundle.profile.siteUrl,
        }, pageStyle),
        'utf8'
      );
      filesWritten.push(relPagePath);
    }

    // 3. Media Library: only the files current photos use (so removed or replaced photos stop
    // being published), plus each album's signed manifest
    const missingMedia: string[] = [];
    for (const { url, file } of this.localMediaFiles()) {
      // An unsafe or missing library address is reported, never written (see isSafeLocalMediaUrl)
      if (!file || !fs.existsSync(file) || !this.mediaStoreDir) {
        missingMedia.push(url);
        continue;
      }
      // The published path comes from where the file really is in the library, not from the
      // stored address, and must stay inside the export folder
      const relPath = `media/${path.relative(this.mediaStoreDir, file).split(path.sep).join('/')}`;
      const dest = safeOutputPath(outputDir, relPath);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(file, dest);
      filesWritten.push(relPath);
    }
    for (const { path: manifestPath, doc } of this.db.buildSignedAlbumManifests()) {
      writeJson(manifestPath, doc);
    }

    // 3b. Favicon generated from the local Profile Photo (overwritten whenever the profile photo changes)
    const faviconPngPath = path.join(outputDir, 'favicon.png');
    const faviconIcoPath = path.join(outputDir, 'favicon.ico');
    let faviconHash = '';
    if (this.mediaStoreDir && bundle.profile.avatarUrl && MediaLibrary.isLocalUrl(bundle.profile.avatarUrl)) {
      const avatarFile = new MediaLibrary(this.mediaStoreDir).resolveLocalUrl(bundle.profile.avatarUrl);
      if (avatarFile && fs.existsSync(avatarFile)) {
        try {
          const { png, ico } = makeFaviconImages(fs.readFileSync(avatarFile));
          fs.writeFileSync(faviconPngPath, png.buffer);
          fs.writeFileSync(faviconIcoPath, ico);
          filesWritten.push('favicon.png', 'favicon.ico');
          faviconHash = crypto.createHash('sha256').update(png.buffer).digest('hex').slice(0, 12);
        } catch {
          // Unsupported or unreadable image: skip favicon rather than failing site export
        }
      }
    }
    if (!faviconHash) {
      if (fs.existsSync(faviconPngPath)) fs.rmSync(faviconPngPath, { force: true });
      if (fs.existsSync(faviconIcoPath)) fs.rmSync(faviconIcoPath, { force: true });
    }

    // 4. Resolve 1200x630 OG preview images (profile + public posts) and write standalone index.html
    const ogImageByPostId = new Map<string, { url: string; width?: number; height?: number; alt: string }>();
    const writtenOgFiles = new Set<string>();
    const deriveLocalOgImage = (localMediaUrl: string): string | null => {
      if (!this.mediaStoreDir || !localMediaUrl || !MediaLibrary.isLocalUrl(localMediaUrl)) return null;
      const srcFile = new MediaLibrary(this.mediaStoreDir).resolveLocalUrl(localMediaUrl);
      if (!srcFile || !fs.existsSync(srcFile)) return null;
      try {
        const raw = fs.readFileSync(srcFile);
        const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
        const relPath = `media/og/${hash}-${OG_CARD_WIDTH}x${OG_CARD_HEIGHT}.jpg`;
        if (!writtenOgFiles.has(relPath)) {
          const encoded = makeOgCoverImage(raw);
          const dest = safeOutputPath(outputDir, relPath);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, encoded.buffer);
          filesWritten.push(relPath);
          writtenOgFiles.add(relPath);
        }
        return relPath;
      } catch {
        return null;
      }
    };

    const profileFallbackOg =
      deriveLocalOgImage(bundle.profile.bannerUrl || '') ||
      deriveLocalOgImage(bundle.profile.avatarUrl || '') ||
      (bundle.profile.bannerUrl && /^https?:\/\//i.test(bundle.profile.bannerUrl) ? bundle.profile.bannerUrl : '') ||
      (bundle.profile.avatarUrl && /^https?:\/\//i.test(bundle.profile.avatarUrl) ? bundle.profile.avatarUrl : '');

    // Collect every published public `post` (recent window + signed monthly archives)
    const allPublishedPosts: SharedItem[] = [];
    const seenPostIds = new Set<string>();
    const collectPosts = (list: SharedItem[] | undefined) => {
      for (const item of list || []) {
        if (item.type !== 'post' || seenPostIds.has(item.id)) continue;
        seenPostIds.add(item.id);
        allPublishedPosts.push(item);
      }
    };
    collectPosts(bundle.items.items);
    for (const arch of bundle.archives || []) {
      collectPosts(arch.doc.items);
    }

    const ogCacheDir = this.mediaStoreDir ? path.join(this.mediaStoreDir, 'og-cache') : '';
    const siteHost = (() => {
      try {
        return new URL(bundle.profile.siteUrl || '').host;
      } catch {
        return '';
      }
    })();

    for (const post of allPublishedPosts) {
      let chosenUrl = '';
      let is1200x630 = false;
      if (post.mediaUrl) {
        const derived = deriveLocalOgImage(post.mediaUrl);
        if (derived) {
          chosenUrl = derived;
          is1200x630 = true;
        } else if (/^https?:\/\//i.test(post.mediaUrl)) {
          chosenUrl = post.mediaUrl;
        }
      }
      if (!chosenUrl && ogCacheDir) {
        const excerpt = markdownToPlainText(stripAnnotationsFromMarkdown(post.commentary || ''))
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200);
        const cardInput: TextOgCardInput = {
          title: post.title,
          excerpt,
          authorName: bundle.profile.displayName,
          siteHost,
          accentColor: bundle.profile.appearance?.accent,
        };
        const hash = textOgCardHash(cardInput);
        const cachedFile = path.join(ogCacheDir, `${hash}.jpg`);
        if (fs.existsSync(cachedFile)) {
          const relPath = `media/og/card-${hash}-${OG_CARD_WIDTH}x${OG_CARD_HEIGHT}.jpg`;
          if (!writtenOgFiles.has(relPath)) {
            const dest = safeOutputPath(outputDir, relPath);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(cachedFile, dest);
            filesWritten.push(relPath);
            writtenOgFiles.add(relPath);
          }
          chosenUrl = relPath;
          is1200x630 = true;
        }
      }
      if (!chosenUrl && profileFallbackOg) {
        chosenUrl = profileFallbackOg;
        is1200x630 = profileFallbackOg.startsWith('media/og/');
      }
      if (chosenUrl) {
        ogImageByPostId.set(post.id, {
          url: chosenUrl,
          ...(is1200x630 ? { width: OG_CARD_WIDTH, height: OG_CARD_HEIGHT } : {}),
          alt: `${post.title} — ${bundle.profile.displayName}`,
        });
      }
    }

    const indexHtml = this.buildStandaloneProfileHtml(bundle, {
      faviconHash,
      profileOgImage: profileFallbackOg
        ? {
            url: profileFallbackOg,
            ...(profileFallbackOg.startsWith('media/og/') ? { width: OG_CARD_WIDTH, height: OG_CARD_HEIGHT } : {}),
            alt: bundle.profile.displayName,
          }
        : undefined,
    });

    fs.writeFileSync(path.join(outputDir, 'index.html'), indexHtml, 'utf8');
    filesWritten.push('index.html');

    // 4b. A shareable page for each album (the publish ledger deletes pages of removed albums)
    for (const album of bundle.albums.albums) {
      if (!album.slug) continue;
      const relPath = albumPagePath(album.slug);
      const fullPath = safeOutputPath(outputDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, this.buildStandaloneProfileHtml(bundle, { albumId: album.id, faviconHash }), 'utf8');
      filesWritten.push(relPath);
    }

    // 4c. A shareable page for each published public `post` (posts/<id>-<title-slug>/index.html)
    for (const post of allPublishedPosts) {
      const slug = post.slug || buildPostSlug(post.id, post.title);
      const relPath = postPagePath(slug);
      const fullPath = safeOutputPath(outputDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(
        fullPath,
        this.buildStandaloneProfileHtml(bundle, {
          postItem: post,
          postOgImage: ogImageByPostId.get(post.id),
          faviconHash,
        }),
        'utf8'
      );
      filesWritten.push(relPath);
    }

    // 4d. Discovery companions: sitemap.xml, robots.txt, and feed.xml (Atom 1.0)
    const sitemapPath = safeOutputPath(outputDir, 'sitemap.xml');
    fs.writeFileSync(sitemapPath, this.buildSitemapXml(bundle, allPublishedPosts), 'utf8');
    filesWritten.push('sitemap.xml');

    const robotsPath = safeOutputPath(outputDir, 'robots.txt');
    fs.writeFileSync(robotsPath, this.buildRobotsTxt(bundle), 'utf8');
    filesWritten.push('robots.txt');

    const feedPath = safeOutputPath(outputDir, 'feed.xml');
    fs.writeFileSync(feedPath, this.buildAtomFeedXml(bundle, allPublishedPosts.slice(0, 50)), 'utf8');
    filesWritten.push('feed.xml');

    // 5. Write .nojekyll so GitHub Pages serves /.well-known/did.json without ignoring dot-folders
    fs.writeFileSync(path.join(outputDir, '.nojekyll'), '', 'utf8');
    filesWritten.push('.nojekyll');

    // 5b. Write .htaccess so Apache / LiteSpeed hosts resolve DirectoryIndex index.html on subdirectories (preventing 403 Forbidden on /social/), allow CORS on JSON endpoints,
    // and make browsers recheck pages and JSON on each visit so a new publish shows up right away (media names are content-hashed, so they can stay cached)
    const htaccessContent = [
      'DirectoryIndex index.html',
      '<IfModule mod_headers.c>',
      '  <FilesMatch "\\.(json)$">',
      '    Header set Access-Control-Allow-Origin "*"',
      '  </FilesMatch>',
      '  <FilesMatch "\\.(html|json)$">',
      '    Header set Cache-Control "no-cache"',
      '  </FilesMatch>',
      '  <FilesMatch "^favicon\\.(ico|png)$">',
      '    Header set Cache-Control "no-cache"',
      '  </FilesMatch>',
      '</IfModule>',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(outputDir, '.htaccess'), htaccessContent, 'utf8');
    filesWritten.push('.htaccess');

    // 6. Optional Add-On: Write /ads.txt when Google AdSense Add-On is enabled (or remove if disabled)
    const adsTxtPath = path.join(outputDir, 'ads.txt');
    const adsAddon = bundle.profile.adsAddon;
    const normalizedPubId = normalizeAdSensePublisherId(adsAddon?.publisherId);
    if (adsAddon?.enabled && adsAddon.generateAdsTxt !== false && normalizedPubId) {
      const pubWithoutCa = normalizedPubId.replace(/^ca-/i, '');
      const adsTxtContent = `google.com, ${pubWithoutCa}, DIRECT, f08c47fec0942fa0\n`;
      fs.writeFileSync(adsTxtPath, adsTxtContent, 'utf8');
      filesWritten.push('ads.txt');
    } else if (fs.existsSync(adsTxtPath)) {
      fs.rmSync(adsTxtPath, { force: true });
    }

    return {
      outputDir,
      filesWritten,
      bundle,
      missingMedia,
    };
  }

  /** Media Library files referenced by photos, with their location in the library folder. */
  /**
   * Studio's preview of a hosted ring's page, as it will publish (with local banner images). Shown
   * in a sandboxed iframe with no scripts or popups, so its links don't go anywhere.
   */
  public buildRingPagePreviewHtml(ringId: string): string {
    const hub = this.db.buildSignedHubDocuments().find(({ ring }) => ring.id === ringId);
    if (!hub) throw new Error(`Hosted ring "${ringId}" not found.`);
    const doc = hub.ring.bannerUrl.startsWith('media/')
      ? { ...hub.doc, bannerUrl: `studio-media://local/${hub.ring.bannerUrl}` }
      : hub.doc;
    return buildRingDirectoryHtml(doc, { ...ringPageStyleFor(this.db.getProfile()), preview: true });
  }

  private localMediaFiles(): Array<{ url: string; file: string | null }> {
    if (!this.mediaStoreDir) return [];
    const library = new MediaLibrary(this.mediaStoreDir);
    return [...this.db.getLocalMediaReferences().urls].sort().map((url) => ({ url, file: library.resolveLocalUrl(url) }));
  }

  /**
   * Produces a zero-dependency, self-contained HTML profile website that dynamically loads
   * `/api/*.json` when hosted on an HTTP server, and falls back to `window.__WEBRING_BUNDLE__`
   * when opened locally via `file://`.
   */
  /**
   * The published profile page. With `preview: true` it's the Studio's live preview instead: the
   * same page plus a base URL for local Media Library images and a bridge that sends link clicks
   * to Studio. Preview extras are never part of a published file.
   */
  /**
   * Generates a clean, zero-JS static /llms.txt Markdown index following the llms.txt convention.
   * Strictly includes ONLY already-public profile, posts, links, and public communities — NEVER
   * private memory notes, private friends, or saved bookmarks.
   */
  public buildLlmsTxt(bundle: CompleteSiteBundle): string {
    const p = bundle.profile;
    const base = p.siteUrl.replace(/\/+$/, '');
    const lines: string[] = [];
    lines.push(`# ${p.displayName}`);
    lines.push('');
    if (p.tagline) {
      lines.push(`> ${p.tagline}`);
      lines.push('');
    }
    lines.push(`- **Identity (DID):** \`${p.did}\``);
    lines.push(`- **Site:** ${base}`);
    if (p.handle) lines.push(`- **Handle:** ${p.handle}`);
    if (p.location) lines.push(`- **Location:** ${p.location}`);
    if (p.interests?.length) lines.push(`- **Interests:** ${p.interests.join(', ')}`);
    if (p.now?.text) lines.push(`- **Now:** ${markdownToPlainText(p.now.text).replace(/\s+/g, ' ').trim()}`);
    lines.push('');

    if (p.bio) {
      lines.push('## About');
      lines.push('');
      lines.push(markdownToPlainText(p.bio).trim());
      lines.push('');
    }

    lines.push('## Signed JSON Endpoints');
    lines.push('');
    lines.push(`- [DID Identity](${base}/.well-known/did.json): W3C did:web document & Ed25519 verification key`);
    lines.push(`- [Manifest](${base}/api/manifest.json): Signed site manifest & document fingerprints`);
    lines.push(`- [Profile](${base}/api/profile.json): Signed profile metadata`);
    lines.push(`- [Posts & Items](${base}/api/items.json): Signed wall posts, recommendations, events & shares`);
    lines.push(`- [Photo Albums](${base}/api/albums.json): Signed photo album index`);
    lines.push('');

    const recentPosts = (bundle.items.items || []).filter((i) => i.type === 'post').slice(0, 20);
    if (recentPosts.length) {
      lines.push('## Recent Public Posts');
      lines.push('');
      for (const post of recentPosts) {
        const date = String(post.createdAt || '').slice(0, 10);
        const tagStr = post.tags?.length ? ` [${post.tags.map((t) => `#${t}`).join(' ')}]` : '';
        const summary = markdownToPlainText(stripAnnotationsFromMarkdown(post.commentary || ''))
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 180);
        const slug = post.slug || buildPostSlug(post.id, post.title);
        const postHref = buildPostAbsolutePageUrl(p.siteUrl || '', slug);
        lines.push(`- [${post.title}](${postHref}) (${date})${tagStr}${summary ? `: ${summary}` : ''}`);
      }
      lines.push('');
    }

    if (p.customLinks?.length) {
      lines.push('## Links');
      lines.push('');
      for (const link of p.customLinks) {
        if (link.url && /^https?:\/\//i.test(link.url)) {
          lines.push(`- [${link.label || link.url}](${link.url})`);
        }
      }
      lines.push('');
    }

    const publicComms = this.getPublicWebringCommunities();
    if (publicComms.length) {
      lines.push('## Public Communities');
      lines.push('');
      for (const hub of publicComms) {
        lines.push(`- [${hub.title || hub.url}](${hub.url})`);
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  private getPublicWebringCommunities() {
    return this.db.getWebringHubs().filter((h) => {
      if (h.membership !== 'member' || h.visibility !== 'public' || !h.webringOptIn) return false;
      try {
        const parsed = new URL(h.url);
        if (parsed.protocol === 'https:') return true;
        if (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
          return true;
        }
        return false;
      } catch {
        return false;
      }
    });
  }

  /**
   * Script-free HTML navigation bars for communities where the user is a public member
   * and explicitly opted into the community webring. Zero <script>, plain <a> redirects.
   */
  private renderCommunityBarsHtml(did: string): string {
    const communities = this.getPublicWebringCommunities();
    if (!communities.length) return '';
    const fromParam = encodeURIComponent(did);
    const bars = communities.map((hub) => {
      const base = hub.url.replace(/\/+$/, '');
      const title = this.escapeHtml(hub.title || base);
      const hubHref = this.escapeHtml(`${base}/`);
      const prevHref = this.escapeHtml(`${base}/ring/prev?from=${fromParam}`);
      const randomHref = this.escapeHtml(`${base}/ring/random?from=${fromParam}`);
      const nextHref = this.escapeHtml(`${base}/ring/next?from=${fromParam}`);
      return (
        `<nav class="community-bar card-surface rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs" aria-label="${title} webring">` +
        `<a href="${hubHref}" rel="noopener noreferrer" class="font-semibold hover:underline">${title}</a>` +
        `<div class="flex items-center gap-3">` +
        `<a href="${prevHref}" rel="noopener noreferrer" class="hover:underline">&larr; Prev</a>` +
        `<a href="${randomHref}" rel="noopener noreferrer" class="hover:underline">Random</a>` +
        `<a href="${nextHref}" rel="noopener noreferrer" class="hover:underline">Next &rarr;</a>` +
        `</div>` +
        `</nav>`
      );
    });
    return `\n  <div class="max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 mt-4 space-y-2">${bars.join('')}</div>`;
  }

  /**
   * Optional GUI pre-pass: renders 1200x630 JPEG Open Graph cards for text-only posts into
   * `mediaStoreDir/og-cache/` using Electron's offscreen BrowserWindow. Safe no-op when headless.
   */
  public async prepareTextOgCards(): Promise<number> {
    if (!this.mediaStoreDir) return 0;
    const bundle = this.db.buildSignedSiteBundle({ publish: true });
    const ogCacheDir = path.join(this.mediaStoreDir, 'og-cache');
    const siteHost = (() => {
      try {
        return new URL(bundle.profile.siteUrl || '').host;
      } catch {
        return '';
      }
    })();
    const posts: SharedItem[] = [];
    const seen = new Set<string>();
    const add = (list?: SharedItem[]) => {
      for (const item of list || []) {
        if (item.type !== 'post' || item.mediaUrl || seen.has(item.id)) continue;
        seen.add(item.id);
        posts.push(item);
      }
    };
    add(bundle.items.items);
    for (const arch of bundle.archives || []) add(arch.doc.items);
    let rendered = 0;
    for (const post of posts) {
      const excerpt = markdownToPlainText(stripAnnotationsFromMarkdown(post.commentary || ''))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);
      const out = await ensureCachedTextOgCard(ogCacheDir, {
        title: post.title,
        excerpt,
        authorName: bundle.profile.displayName,
        siteHost,
        accentColor: bundle.profile.appearance?.accent,
      });
      if (out) rendered += 1;
    }
    return rendered;
  }

  private escapeXml(value: string): string {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  private buildSitemapXml(bundle: CompleteSiteBundle, posts: SharedItem[]): string {
    const base = String(bundle.profile.siteUrl || '').replace(/\/+$/, '');
    const entries: Array<{ loc: string; lastmod?: string }> = [
      { loc: `${base}/`, lastmod: bundle.profile.updatedAt || bundle.manifest.updatedAt },
    ];
    for (const album of bundle.albums.albums) {
      if (!album.slug) continue;
      entries.push({
        loc: `${base}/${albumPagePath(album.slug).replace(/index\.html$/, '')}`,
        lastmod: album.updatedAt || album.createdAt,
      });
    }
    for (const post of posts) {
      const slug = post.slug || buildPostSlug(post.id, post.title);
      entries.push({
        loc: buildPostAbsolutePageUrl(base, slug),
        lastmod: post.updatedAt || post.createdAt,
      });
    }
    const urls = entries
      .map(
        (e) =>
          `  <url>\n    <loc>${this.escapeXml(e.loc)}</loc>${
            e.lastmod ? `\n    <lastmod>${this.escapeXml(e.lastmod)}</lastmod>` : ''
          }\n  </url>`
      )
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  }

  private buildRobotsTxt(bundle: CompleteSiteBundle): string {
    const base = String(bundle.profile.siteUrl || '').replace(/\/+$/, '');
    const lines = ['User-agent: *', 'Allow: /'];
    if (base && !isPlaceholderSiteUrl(base)) {
      lines.push(`Sitemap: ${base}/sitemap.xml`);
    }
    return lines.join('\n') + '\n';
  }

  private buildAtomFeedXml(bundle: CompleteSiteBundle, posts: SharedItem[]): string {
    const base = String(bundle.profile.siteUrl || '').replace(/\/+$/, '');
    const updated = posts[0]?.updatedAt || posts[0]?.createdAt || bundle.profile.updatedAt || new Date().toISOString();
    const subtitle = markdownToPlainText(bundle.profile.tagline || bundle.profile.bio || '').slice(0, 200);
    const entries = posts
      .map((post) => {
        const slug = post.slug || buildPostSlug(post.id, post.title);
        const link = buildPostAbsolutePageUrl(base, slug);
        const summary = markdownToPlainText(stripAnnotationsFromMarkdown(post.commentary || ''))
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 400);
        const postUpdated = post.updatedAt || post.createdAt;
        return [
          '  <entry>',
          `    <id>${this.escapeXml(post.canonicalUrl)}</id>`,
          `    <title>${this.escapeXml(post.title)}</title>`,
          `    <link rel="alternate" type="text/html" href="${this.escapeXml(link)}" />`,
          `    <published>${this.escapeXml(post.createdAt)}</published>`,
          `    <updated>${this.escapeXml(postUpdated)}</updated>`,
          summary ? `    <summary>${this.escapeXml(summary)}</summary>` : '',
          '  </entry>',
        ]
          .filter(Boolean)
          .join('\n');
      })
      .join('\n');

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<feed xmlns="http://www.w3.org/2005/Atom">',
      `  <id>${this.escapeXml(`${base}/`)}</id>`,
      `  <title>${this.escapeXml(bundle.profile.displayName)}</title>`,
      subtitle ? `  <subtitle>${this.escapeXml(subtitle)}</subtitle>` : '',
      `  <updated>${this.escapeXml(updated)}</updated>`,
      `  <link rel="alternate" type="text/html" href="${this.escapeXml(`${base}/`)}" />`,
      `  <link rel="self" type="application/atom+xml" href="${this.escapeXml(`${base}/feed.xml`)}" />`,
      `  <author><name>${this.escapeXml(bundle.profile.displayName)}</name></author>`,
      entries,
      '</feed>',
      '',
    ]
      .filter((line) => line !== '')
      .join('\n');
  }

  public buildStandaloneProfileHtml(
    bundle: CompleteSiteBundle,
    options: {
      preview?: boolean;
      albumId?: string;
      postItem?: SharedItem;
      postOgImage?: { url: string; width?: number; height?: number; alt: string };
      profileOgImage?: { url: string; width?: number; height?: number; alt: string };
      faviconHash?: string;
    } = {}
  ): string {
    const preview = options.preview === true;
    const album = options.albumId ? bundle.albums.albums.find((a) => a.id === options.albumId) : undefined;
    const albumId = album ? album.id : '';
    const postItem = !album ? options.postItem : undefined;
    const postId = postItem ? postItem.id : '';
    const markdownSource = renderMarkdown.toString();
    const templateSource = renderTemplatePage.toString();
    const plainTextSource = markdownToPlainText.toString();
    const appearance = bundle.profile.appearance || {};
    // Archives aren't embedded in the published page (it fetches them); the preview, which can't
    // fetch, gets them embedded so "Older posts" works there too
    const { archives = [], ...fullBundle } = bundle;
    // An album's page carries only that album; a post's page carries only that post + comments targeting it
    const pageBundle = album
      ? { ...fullBundle, items: { ...fullBundle.items, items: [] }, albums: { ...fullBundle.albums, albums: [album] } }
      : postItem
        ? {
            ...fullBundle,
            items: {
              ...fullBundle.items,
              items: [
                postItem,
                ...(fullBundle.items.items || []).filter(
                  (i) => i.id !== postItem.id && i.type === 'comment' && i.targetUrl === postItem.canonicalUrl
                ),
              ],
            },
            albums: { ...fullBundle.albums, albums: [] },
          }
        : fullBundle;
    const archivesJson = preview ? embedJson(Object.fromEntries(archives.map((a) => ['/' + a.path, a.doc]))) : '';
    // Interactive extras are on unless turned off in Site Design; when off they aren't embedded
    const enhancementsSource = appearance.interactions === 'off' ? 'null' : installPageEnhancements.toString();
    if (/<\/script/i.test(markdownSource + plainTextSource + templateSource + enhancementsSource)) {
      throw new Error('Page renderer source cannot be embedded safely.');
    }
    const safeJson = embedJson(pageBundle);

    const analytics = bundle.profile.analyticsAddon;
    const hasValidAnalytics = Boolean(
      analytics?.enabled && isValidGa4MeasurementId(analytics.measurementId)
    );
    const gaId = hasValidAnalytics ? analytics!.measurementId.trim().toUpperCase() : '';

    const ads = bundle.profile.adsAddon;
    const adsPubId = ads?.enabled ? normalizeAdSensePublisherId(ads.publisherId) : '';
    const hasValidAds = Boolean(ads?.enabled && adsPubId);

    const scriptSrcExtras = [
      hasValidAnalytics
        ? 'https://www.googletagmanager.com https://www.google-analytics.com'
        : '',
      hasValidAds
        ? 'https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google'
        : '',
    ]
      .filter(Boolean)
      .join(' ');

    const frameSrcExtras = hasValidAds
      ? ' https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://pagead2.googlesyndication.com https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google'
      : '';

    const analyticsHeadSnippet = hasValidAnalytics
      ? `
  <!-- Optional Profile Add-On: Google Analytics (GA4) -->
  <script async src="https://www.googletagmanager.com/gtag/js?id=${gaId}"></script>
  <script>
    (function() {
      var respectDnt = ${analytics!.respectDoNotTrack !== false ? 'true' : 'false'};
      if (respectDnt && (navigator.doNotTrack === '1' || window.doNotTrack === '1')) {
        return;
      }
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      window.gtag = gtag;
      gtag('js', new Date());
      gtag('config', '${gaId}', { anonymize_ip: ${analytics!.anonymizeIp !== false ? 'true' : 'false'} });
    })();
  </script>`
      : '';

    const adsHeadSnippet = hasValidAds
      ? `
  <!-- Optional Profile Add-On: Google AdSense (${adsPubId}) -->
  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${adsPubId}" crossorigin="anonymous"></script>`
      : '';

    const siteUrl = String(bundle.profile.siteUrl || '').replace(/\/+$/, '');
    const absolute = (u: string) => (/^https?:\/\//i.test(u) ? u : `${siteUrl}/${u.replace(/^(\.\/|\/)+/, '')}`);
    const og = (property: string, content: string) => `\n  <meta property="${property}" content="${this.escapeHtml(content)}" />`;
    const metaName = (name: string, content: string) => `\n  <meta name="${name}" content="${this.escapeHtml(content)}" />`;

    let socialHead = '';
    let postNoscriptFallback = '';
    if (album) {
      const cover = album.coverUrl || (album.photos?.[0] ? album.photos[0].thumbUrl || album.photos[0].url : '');
      const description = markdownToPlainText(album.description || '').slice(0, 200);
      const albumUrl = absolute(album.pageUrl || albumPagePath(album.slug || '').replace(/index\.html$/, ''));
      socialHead =
        '\n  <base href="../../">' +
        `\n  <link rel="canonical" href="${this.escapeHtml(albumUrl)}" />` +
        og('og:type', 'website') +
        og('og:site_name', bundle.profile.displayName) +
        og('og:title', `${album.title} · ${bundle.profile.displayName}`) +
        og('og:description', description) +
        (cover ? og('og:image', absolute(cover)) : '') +
        og('og:url', albumUrl) +
        metaName('twitter:card', 'summary_large_image');
    } else if (postItem) {
      const slug = postItem.slug || buildPostSlug(postItem.id, postItem.title);
      const postUrl = absolute(postPageUrl(slug));
      const cleanBody = markdownToPlainText(stripAnnotationsFromMarkdown(postItem.commentary || ''))
        .replace(/\s+/g, ' ')
        .trim();
      const description = (cleanBody || bundle.profile.tagline || `A post by ${bundle.profile.displayName}`).slice(0, 200);
      const ogImg = options.postOgImage;
      const absImg = ogImg?.url ? absolute(ogImg.url) : '';
      const twitterCard = absImg ? 'summary_large_image' : 'summary';
      const jsonLd = embedJson({
        '@context': 'https://schema.org',
        '@type': 'SocialMediaPosting',
        headline: postItem.title,
        description,
        datePublished: postItem.createdAt,
        ...(postItem.updatedAt ? { dateModified: postItem.updatedAt } : {}),
        url: postUrl,
        ...(absImg ? { image: absImg } : {}),
        author: {
          '@type': 'Person',
          name: bundle.profile.displayName,
          url: `${siteUrl}/`,
        },
      });
      socialHead =
        '\n  <base href="../../">' +
        `\n  <link rel="canonical" href="${this.escapeHtml(postUrl)}" />` +
        metaName('description', description) +
        og('og:type', 'article') +
        og('og:site_name', bundle.profile.displayName) +
        og('og:title', `${postItem.title} · ${bundle.profile.displayName}`) +
        og('og:description', description) +
        og('og:url', postUrl) +
        og('article:published_time', postItem.createdAt) +
        (postItem.updatedAt ? og('article:modified_time', postItem.updatedAt) : '') +
        og('article:author', bundle.profile.displayName) +
        (postItem.tags || []).slice(0, 6).map((t) => og('article:tag', t)).join('') +
        (absImg
          ? og('og:image', absImg) +
            (ogImg?.width ? og('og:image:width', String(ogImg.width)) : '') +
            (ogImg?.height ? og('og:image:height', String(ogImg.height)) : '') +
            (ogImg?.alt ? og('og:image:alt', ogImg.alt) : '')
          : '') +
        metaName('twitter:card', twitterCard) +
        metaName('twitter:title', `${postItem.title} · ${bundle.profile.displayName}`) +
        metaName('twitter:description', description) +
        (absImg ? metaName('twitter:image', absImg) : '') +
        `\n  <script type="application/ld+json">${jsonLd}</script>`;

      // Server-rendered fallback inside #profile-root so crawlers & no-JS readers see real semantic HTML
      postNoscriptFallback = `<article class="card-surface rounded-2xl p-6 max-w-3xl mx-auto"><h1>${this.escapeHtml(postItem.title)}</h1><p>${this.escapeHtml(bundle.profile.displayName)}</p>${absImg ? `<img src="${this.escapeHtml(absImg)}" alt="${this.escapeHtml(postItem.title)}" />` : ''}${cleanBody ? `<p>${this.escapeHtml(cleanBody)}</p>` : ''}</article>`;
    } else {
      // Profile homepage Open Graph + Twitter Card + canonical
      const profileUrl = `${siteUrl}/`;
      const description = markdownToPlainText(bundle.profile.tagline || bundle.profile.bio || `${bundle.profile.displayName}'s federated profile & webring`)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);
      const profImg = options.profileOgImage;
      const absImg = profImg?.url ? absolute(profImg.url) : '';
      socialHead =
        `\n  <link rel="canonical" href="${this.escapeHtml(profileUrl)}" />` +
        metaName('description', description) +
        og('og:type', 'profile') +
        og('og:site_name', bundle.profile.displayName) +
        og('og:title', `${bundle.profile.displayName} — Federated Profile & Webring`) +
        og('og:description', description) +
        og('og:url', profileUrl) +
        (absImg
          ? og('og:image', absImg) +
            (profImg?.width ? og('og:image:width', String(profImg.width)) : '') +
            (profImg?.height ? og('og:image:height', String(profImg.height)) : '') +
            (profImg?.alt ? og('og:image:alt', profImg.alt) : '')
          : '') +
        metaName('twitter:card', absImg ? 'summary_large_image' : 'summary') +
        metaName('twitter:title', `${bundle.profile.displayName} — Federated Profile & Webring`) +
        metaName('twitter:description', description) +
        (absImg ? metaName('twitter:image', absImg) : '');
    }
    const pageTitle = album
      ? `${album.title} · ${bundle.profile.displayName}`
      : postItem
        ? `${postItem.title} · ${bundle.profile.displayName}`
        : `${bundle.profile.displayName} — Federated Profile & Webring`;

    const commentProvider = bundle.profile.commentConfig?.provider;
    const hasGiscus = commentProvider === 'giscus' && Boolean(bundle.profile.commentConfig?.giscusRepo);
    const hasUtterances = commentProvider === 'utterances' && Boolean(bundle.profile.commentConfig?.giscusRepo);
    const commentHost = hasGiscus ? ' https://giscus.app' : hasUtterances ? ' https://utteranc.es' : '';
    const frameSrcDirective = `${commentHost}${frameSrcExtras}`.trim();
    const frameSrcClause = frameSrcDirective ? ` frame-src ${frameSrcDirective};` : " frame-src 'none';";

    const cssCandidates = [
      path.join(__dirname, '../assets/site.css'),
      path.join(__dirname, '../../../electron/assets/site.css'),
      path.join(__dirname, '../../electron/assets/site.css'),
    ];
    const compiledSiteCss = loadSiteCss(cssCandidates);
    const logoCandidates = [
      path.join(__dirname, '../assets/webring-logo-thumb.png'),
      path.join(__dirname, '../../../electron/assets/webring-logo-thumb.png'),
      path.join(__dirname, '../../electron/assets/webring-logo-thumb.png'),
    ];
    const webringLogoDataUri = loadWebringLogoDataUri(logoCandidates);

    const httpsAvatar = bundle.profile.avatarUrl ? safeExternalUrl(bundle.profile.avatarUrl) : null;
    const faviconHead = options.faviconHash
      ? `\n  <link rel="icon" type="image/png" sizes="64x64" href="./favicon.png?v=${options.faviconHash}" />` +
        `\n  <link rel="icon" type="image/x-icon" href="./favicon.ico?v=${options.faviconHash}" />` +
        `\n  <link rel="apple-touch-icon" href="./favicon.png?v=${options.faviconHash}" />`
      : httpsAvatar && httpsAvatar.startsWith('https://')
        ? `\n  <link rel="icon" href="${this.escapeHtml(httpsAvatar)}" />`
        : '';

    return withInlineScriptHashes(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' ${INLINE_SCRIPT_HASHES}${commentHost}${scriptSrcExtras ? ' ' + scriptSrcExtras : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' https: http: data:${preview ? ' studio-media:' : ''};${frameSrcClause} connect-src 'self' https: http:;" />
  <title>${this.escapeHtml(pageTitle)}</title>${socialHead}${faviconHead}${preview ? '\n  <base href="studio-media://local/" />' : ''}
  <link rel="alternate" type="application/json" title="Webring Manifest" href="./api/manifest.json" />
  <link rel="alternate" type="application/atom+xml" title="${this.escapeHtml(bundle.profile.displayName)} — Posts" href="./feed.xml" />
  <link rel="me" href="${this.escapeHtml(bundle.profile.siteUrl)}" />${analyticsHeadSnippet}${adsHeadSnippet}
  <script>window.__WEBRING_BUNDLE__ = ${safeJson};${albumId ? `\n  window.__WEBRING_ALBUM_ID__ = ${embedJson(albumId)};` : ''}${postId ? `\n  window.__WEBRING_POST_ID__ = ${embedJson(postId)};` : ''}${archivesJson ? `\n  window.__WEBRING_ARCHIVES__ = ${archivesJson};` : ''}</script>
  <style>${compiledSiteCss}</style>
  <style>
    body.theme-neo-webring { background: #0f172a; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; }
    body.theme-minimal-zine { background: #fafaf9; color: #1c1917; font-family: Georgia, Cambria, serif; }
    body.theme-cyber-terminal { background: #050505; color: #4ade80; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    body.theme-cozy-scrapbook { background: #fef3c7; color: #451a03; font-family: system-ui, -apple-system, sans-serif; }
    .card-surface { background: rgba(30, 41, 59, 0.75); border: 1px solid rgba(148, 163, 184, 0.2); }
    body.theme-minimal-zine .card-surface { background: #ffffff; border: 1px solid #e7e5e4; color: #1c1917; }
    body.theme-cyber-terminal .card-surface { background: #0a0f0d; border: 1px solid #22c55e; color: #4ade80; }
    body.theme-cozy-scrapbook .card-surface { background: #fffbeb; border: 2px solid #d97706; color: #451a03; }
    /* Look & feel options (Site Design); each applies only when set */
    body[data-font="sans"] { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif !important; }
    body[data-font="serif"] { font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif !important; }
    body[data-font="rounded"] { font-family: ui-rounded, "SF Pro Rounded", Nunito, "Varela Round", system-ui, sans-serif !important; }
    body[data-font="mono"] { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important; }
    body[data-corners="sharp"] .card-surface, body[data-corners="sharp"] .rounded, body[data-corners="sharp"] .rounded-lg,
    body[data-corners="sharp"] .rounded-xl, body[data-corners="sharp"] .rounded-2xl { border-radius: 0 !important; }
    body[data-corners="soft"] .card-surface, body[data-corners="soft"] .rounded-xl,
    body[data-corners="soft"] .rounded-2xl { border-radius: 1.5rem !important; }
    body[data-surface="flat"] .card-surface { background: transparent !important; border-color: transparent !important; box-shadow: none !important; }
    body[data-banner="short"] .profile-banner { height: 8rem !important; }
    body[data-banner="tall"] .profile-banner { height: 22rem !important; }
    body[data-avatar="circle"] .profile-avatar { border-radius: 9999px !important; }
    body[data-accent] .accent-solid { background: var(--accent) !important; color: var(--accent-ink) !important; }
    body[data-accent] .accent-soft { background: color-mix(in srgb, var(--accent) 20%, transparent) !important; color: var(--accent) !important; }
    body[data-accent] .accent-text { color: var(--accent) !important; }
    body[data-background="gradient"] { background-image: linear-gradient(160deg, color-mix(in srgb, var(--accent, #6366f1) 24%, transparent), transparent 60%) !important; background-attachment: fixed; }
    body[data-background="banner-blur"]::before { content: ""; position: fixed; inset: -60px; z-index: -1; background-image: var(--banner-image); background-size: cover; background-position: center; filter: blur(48px) saturate(1.2); opacity: 0.35; }
    /* Text blocks */
    .album-cards-row .album-card { flex: 0 0 11rem; }
    .prose-block h2 { font-size: 1.4rem; font-weight: 700; margin: 1.1rem 0 0.5rem; }
    .prose-block h3 { font-size: 1.2rem; font-weight: 700; margin: 1rem 0 0.4rem; }
    .prose-block h4, .prose-block h5 { font-weight: 700; margin: 0.9rem 0 0.3rem; }
    .prose-block p { margin: 0.5rem 0; line-height: 1.65; }
    .prose-block ul { list-style: disc; padding-left: 1.5rem; margin: 0.5rem 0; }
    .prose-block ol { list-style: decimal; padding-left: 1.5rem; margin: 0.5rem 0; }
    .prose-block a { text-decoration: underline; }
    .prose-block blockquote { border-left: 3px solid var(--accent, #6366f1); padding-left: 1rem; margin: 0.75rem 0; opacity: 0.9; }
    .prose-block code { background: rgba(0, 0, 0, 0.25); padding: 0.1rem 0.35rem; border-radius: 0.25rem; font-size: 0.9em; }
    .prose-block pre { background: rgba(0, 0, 0, 0.3); padding: 0.75rem 1rem; border-radius: 0.5rem; overflow-x: auto; margin: 0.75rem 0; }
    .prose-block pre code { background: none; padding: 0; }
    .prose-block .code-block { margin: 0.75rem 0; border: 1px solid rgba(148, 163, 184, 0.3); border-radius: 0.5rem; overflow: hidden; background: rgba(0, 0, 0, 0.3); }
    .prose-block .code-block-head { display: flex; align-items: center; justify-content: space-between; padding: 0.25rem 0.75rem; background: rgba(148, 163, 184, 0.12); border-bottom: 1px solid rgba(148, 163, 184, 0.25); }
    .prose-block .code-lang { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.8; }
    .prose-block .code-block pre { margin: 0; border-radius: 0; background: transparent; }
    .prose-block table { width: 100%; border-collapse: collapse; margin: 0.75rem 0; font-size: 0.95em; }
    .prose-block th, .prose-block td { border: 1px solid rgba(148, 163, 184, 0.35); padding: 0.4rem 0.65rem; text-align: left; }
    .prose-block th { font-weight: 700; background: rgba(148, 163, 184, 0.12); }
    .prose-block hr { border: 0; border-top: 1px solid rgba(148, 163, 184, 0.3); margin: 1rem 0; }
    .album-description { max-width: 48rem; }
    .post-body > :first-child, .profile-bio > :first-child { margin-top: 0; }
    .post-body > :last-child, .profile-bio > :last-child { margin-bottom: 0; }
    .album-description p:first-child, .album-description h2:first-child, .album-description h3:first-child { margin-top: 0.25rem; }
    body.shell-stack[data-structure="two-equal"] #profile-root,
    body.shell-stack[data-structure="sidebar-right"] #profile-root,
    body.shell-stack[data-structure="sidebar-left"] #profile-root { max-width: 78rem; }
    .page-columns { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem; align-items: start; }
    .page-col-main, .page-col-aside { min-width: 0; }
    @media (min-width: 900px) {
      .page-columns-two-equal { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
      .page-columns-sidebar-right { grid-template-columns: minmax(0, 2fr) minmax(17rem, 1fr); }
      .page-columns-sidebar-left { grid-template-columns: minmax(17rem, 1fr) minmax(0, 2fr); }
      .page-columns-sidebar-left .page-col-aside { order: -1; }
    }
    .page-col-aside .grid { grid-template-columns: minmax(0, 1fr) !important; }
    .page-col-aside .md\\:col-span-2 { grid-column: auto !important; }
    .page-columns-two-equal .page-col-main .grid,
    .page-columns-two-equal .page-col-aside .grid { grid-template-columns: minmax(0, 1fr) !important; }
    .page-columns-two-equal .md\\:col-span-2 { grid-column: auto !important; }
    .page-col-main .prose-block table, .page-col-aside .prose-block table { display: block; overflow-x: auto; max-width: 100%; }
${TEMPLATE_CSS}${appearance.interactions === 'off' ? '' : ENHANCEMENTS_CSS}
  </style>
</head>
<body class="${templateBodyClasses(bundle.profile.theme)} min-h-screen antialiased pb-20"${this.appearanceAttributes(appearance)}>
  <div id="profile-root" class="max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 sm:pt-6">${postNoscriptFallback}</div>${albumId || postId ? '' : this.renderCommunityBarsHtml(bundle.profile.did)}

  <script>
    (async function() {
      let data = window.__WEBRING_BUNDLE__;
      // Try fetching live JSON files if hosted over HTTP(S)
      if (window.location.protocol.startsWith('http')) {
        // Revalidate each file (a 304 when unchanged) and keep whichever copy is newer, so a cached file never replaces fresher embedded data
        const live = (url, embedded) => fetch(url, { cache: 'no-cache' })
          .then(r => r.ok ? r.json() : null)
          .then(doc => {
            if (!doc || typeof doc !== 'object') return embedded;
            const fetchedAt = Date.parse(doc.updatedAt);
            const embeddedAt = Date.parse(embedded && embedded.updatedAt);
            return !Number.isNaN(embeddedAt) && (Number.isNaN(fetchedAt) || fetchedAt < embeddedAt) ? embedded : doc;
          })
          .catch(() => embedded);
        try {
          const [manifest, profile, albums, items, connections, didDocument] = await Promise.all([
            live('./api/manifest.json', data.manifest),
            live('./api/profile.json', data.profile),
            live('./api/albums.json', data.albums),
            live('./api/items.json', data.items),
            live('./api/connections.json', data.connections),
            live('./.well-known/did.json', data.didDocument)
          ]);
          data = { manifest, profile, albums, items, connections, didDocument };
        } catch (err) {
          console.warn('Using embedded bundle fallback:', err);
        }
      }

      const root = document.getElementById('profile-root');
      const { profile, albums, items, connections } = data;

      function esc(str) {
        return String(str || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function safeUrl(url) {
        const raw = String(url || '').trim();
        if (!raw) return '#';
        const lower = raw.toLowerCase();
        if (
          lower.startsWith('https://') ||
          lower.startsWith('http://') ||
          lower.startsWith('webring://') ||
          lower.startsWith('./') ||
          lower.startsWith('/') ||
          lower.startsWith('media/') ||
          lower.startsWith('albums/')
        ) {
          return esc(raw);
        }
        return '#blocked-unsafe-url';
      }

      const renderMarkdown = ${markdownSource};
      const markdownToPlainText = ${plainTextSource};
      const formatRelativeTime = ${formatRelativeTime.toString()};
      function relTimeTag(iso) {
        if (!iso) return '';
        const rel = formatRelativeTime(String(iso));
        if (!rel) return '';
        const d = new Date(iso);
        const full = isNaN(d.getTime()) ? '' : d.toLocaleString();
        return '<time class="rel-time" data-iso="' + esc(iso) + '" datetime="' + esc(iso) + '" title="' + esc(full) + '">' + esc(rel) + '</time>';
      }
      const DEFAULT_LAYOUT = ${JSON.stringify(DEFAULT_LAYOUT)};

      // Look & feel (also set on <body> at publish; re-applied in case live profile.json differs)
      const ALLOWED_STRUCTURES = ['two-equal', 'sidebar-right', 'sidebar-left'];
      const HEX_RE = /^#[0-9a-fA-F]{6}$/;
      function hexLum(hex) {
        const n = parseInt(hex.slice(1), 16);
        return (0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) / 255;
      }
      function applyAppearance(a) {
        a = a || {};
        const body = document.body;
        const set = (key, value) => value ? body.setAttribute('data-' + key, value) : body.removeAttribute('data-' + key);
        const allow = (v, list) => (typeof v === 'string' && list.includes(v) ? v : '');
        const setColorVar = (prop, value) => {
          if (HEX_RE.test(value || '')) {
            body.style.setProperty(prop, value);
            return true;
          }
          body.style.removeProperty(prop);
          return false;
        };
        set('font', allow(a.font, ['sans', 'serif', 'rounded', 'mono']));
        set('heading-font', allow(a.headingFont, ['sans', 'serif', 'rounded', 'mono']));
        set('font-size', allow(a.fontSize, ['compact', 'comfortable']));
        set('density', allow(a.density, ['compact', 'spacious']));
        set('corners', allow(a.corners, ['sharp', 'soft']));
        set('border-width', allow(a.borderWidth, ['none', 'thin', 'medium', 'thick']));
        set('shadow', allow(a.shadow, ['none', 'subtle', 'elevated']));
        set('surface', a.surface === 'flat' ? 'flat' : '');
        set('banner', allow(a.bannerHeight, ['short', 'tall']));
        set('avatar', a.avatarShape === 'circle' ? 'circle' : '');
        set('background', allow(a.background, ['gradient', 'banner-blur']));
        set('structure', allow(a.pageStructure, ALLOWED_STRUCTURES));
        if (HEX_RE.test(a.accent || '')) {
          body.setAttribute('data-accent', '');
          body.style.setProperty('--accent', a.accent);
          body.style.setProperty('--accent-ink', hexLum(a.accent) > 0.6 ? '#0b1020' : '#ffffff');
        } else {
          body.removeAttribute('data-accent');
          body.style.removeProperty('--accent');
          body.style.removeProperty('--accent-ink');
        }
        let hasPalette = false;
        if (setColorVar('--wr-page-bg', a.pageBg)) hasPalette = true;
        if (setColorVar('--wr-page-bg-2', a.pageBgSecondary)) hasPalette = true;
        if (setColorVar('--wr-surface-bg', a.surfaceBg)) hasPalette = true;
        if (setColorVar('--wr-header-bg', a.headerBg)) hasPalette = true;
        if (setColorVar('--wr-text', a.textColor)) hasPalette = true;
        if (setColorVar('--wr-muted', a.mutedTextColor)) hasPalette = true;
        if (setColorVar('--wr-border', a.borderColor)) hasPalette = true;
        if (setColorVar('--wr-link', a.linkColor)) hasPalette = true;
        if (hasPalette) {
          body.setAttribute('data-custom-palette', '');
          if (HEX_RE.test(a.pageBg || '')) {
            body.classList.toggle('tpl-light', hexLum(a.pageBg) > 0.55);
          }
        } else {
          body.removeAttribute('data-custom-palette');
        }
        const banner = String(profile.bannerUrl || '');
        if (a.background === 'banner-blur' && /^(https?:\\/\\/|media\\/|\\.\\/)/i.test(banner) && !/["'()\\\\\\s]/.test(banner)) {
          body.style.setProperty('--banner-image', 'url("' + banner + '")');
        }
      }

      // Templates (siteTemplates.ts): the theme picks the page arrangement as well as the skin
      const TEMPLATES = ${JSON.stringify(TEMPLATE_CONFIG)};
      const renderTemplatePage = ${templateSource};
      const allowedThemes = ${JSON.stringify(ProfileThemeSchema.options)};
      const activeTheme = allowedThemes.includes(profile.theme) && TEMPLATES[profile.theme] ? profile.theme : 'neo-webring';
      const template = TEMPLATES[activeTheme];
      document.body.className = 'theme-' + activeTheme + ' shell-' + template.shell + (template.light ? ' tpl-light' : '') + ' min-h-screen antialiased pb-20';
      applyAppearance(profile.appearance);

      function buildDeepLink(action, targetUrl, title, mediaUrl, category, authorUrlOverride, authorNameOverride) {
        const params = new URLSearchParams();
        params.set('action', action);
        params.set('targetUrl', String(targetUrl || ''));
        if (title) params.set('title', String(title));
        params.set('authorUrl', String(authorUrlOverride || profile.siteUrl || ''));
        params.set('authorName', String(authorNameOverride || profile.displayName || ''));
        if (mediaUrl) params.set('mediaUrl', String(mediaUrl));
        if (category) params.set('category', String(category));
        return esc('webring://interact?' + params.toString());
      }

      const MAX_THREAD_DEPTH = 6;
      const liveHubCommentsByRoot = new Map();
      const hubThreadCounts = new Map();
      const commentCfgObj = profile.commentConfig || {};
      const hubThreadBaseUrl = (function() {
        if (commentCfgObj.provider !== 'webring-hub' || !commentCfgObj.hubUrl) return '';
        try {
          const u = new URL(String(commentCfgObj.hubUrl));
          if (u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) {
            return u.toString().replace(/\\/+$/, '');
          }
        } catch {}
        return '';
      })();

      function getEndorsementsFor(canonicalUrl) {
        return (connections.endorsements || []).filter(e => e.targetCanonicalUrl === canonicalUrl);
      }

      function getCommentPool(rootCanonicalUrl) {
        const fromEndorsements = (connections.endorsements || [])
          .filter(e => e.type === 'comment')
          .map(e => ({
            targetCanonicalUrl: e.targetCanonicalUrl,
            authorSiteUrl: e.authorSiteUrl,
            authorName: e.authorName,
            commentary: e.commentary || '',
            sourceItemUrl: e.sourceItemUrl,
            createdAt: e.createdAt || ''
          }));
        const fromOwn = (items.items || [])
          .filter(i => i.type === 'comment' && i.targetUrl)
          .map(i => ({
            targetCanonicalUrl: i.targetUrl,
            authorSiteUrl: profile.siteUrl,
            authorName: profile.displayName,
            commentary: i.commentary || '',
            sourceItemUrl: i.canonicalUrl,
            createdAt: i.createdAt || ''
          }));
        const fromHub = liveHubCommentsByRoot.get(rootCanonicalUrl) || [];
        const byUrl = new Map();
        for (const c of [...fromEndorsements, ...fromOwn, ...fromHub]) {
          if (!c || !c.sourceItemUrl) continue;
          const prev = byUrl.get(c.sourceItemUrl);
          if (!prev || (!prev.commentary && c.commentary)) byUrl.set(c.sourceItemUrl, c);
        }
        return Array.from(byUrl.values());
      }

      function getCommentTreeFor(canonicalUrl) {
        if (!canonicalUrl) return { roots: [], total: 0, flat: [] };
        const pool = getCommentPool(canonicalUrl);
        const byParent = new Map();
        for (const c of pool) {
          const parent = c.targetCanonicalUrl;
          if (!parent || parent === c.sourceItemUrl) continue;
          if (!byParent.has(parent)) byParent.set(parent, []);
          byParent.get(parent).push(c);
        }
        for (const list of byParent.values()) {
          list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
        }
        const visited = new Set([canonicalUrl]);
        const flat = [];
        function walk(parentUrl, depth) {
          if (depth >= MAX_THREAD_DEPTH) return [];
          const children = byParent.get(parentUrl) || [];
          const out = [];
          for (const c of children) {
            if (visited.has(c.sourceItemUrl)) continue;
            visited.add(c.sourceItemUrl);
            flat.push(c);
            out.push({ ...c, children: walk(c.sourceItemUrl, depth + 1) });
          }
          return out;
        }
        const roots = walk(canonicalUrl, 0);
        return { roots, total: flat.length, flat };
      }

      function getCommentsFor(canonicalUrl) {
        return getCommentTreeFor(canonicalUrl).flat;
      }

      function renderCommentTree(nodes, postTitle, depth, isTemplate) {
        if (!nodes || !nodes.length) return '';
        return nodes.map(c => {
          const replyLink = buildDeepLink('comment', c.sourceItemUrl, postTitle, '', 'comment', c.authorSiteUrl, c.authorName);
          const authorCls = isTemplate ? 'font-bold tpl-accent hover:underline' : 'accent-text font-bold text-indigo-300 hover:underline';
          const cardCls = isTemplate ? 'wr-comment-card text-xs space-y-1' : 'wr-comment-card p-2.5 rounded-lg bg-black/20 border border-white/10 text-xs space-y-1';
          const childHtml = c.children && c.children.length
            ? '<div class="wr-thread-children">' + renderCommentTree(c.children, postTitle, depth + 1, isTemplate) + '</div>'
            : '';
          return '<div class="wr-comment-node">' +
            '<div class="' + cardCls + '">' +
              '<div class="flex items-center justify-between gap-2">' +
                '<a href="' + safeUrl(c.authorSiteUrl) + '" target="_blank" rel="noopener noreferrer" class="' + authorCls + '">' + esc(c.authorName || c.authorSiteUrl) + '</a>' +
                '<span class="flex items-center gap-2 opacity-65">' +
                  (c.createdAt ? '<span>' + relTimeTag(c.createdAt) + '</span>' : '') +
                  '<a href="' + replyLink + '" class="hover:underline font-medium">↩ Reply</a>' +
                '</span>' +
              '</div>' +
              '<div class="prose-block post-body opacity-90">' + renderMarkdown(c.commentary || '') + '</div>' +
            '</div>' +
            childHtml +
          '</div>';
        }).join('');
      }

      function renderThreadSectionInner(item, isTemplate) {
        const tree = getCommentTreeFor(item.canonicalUrl);
        const hubCount = hubThreadCounts.get(item.id) || 0;
        const hasHubData = liveHubCommentsByRoot.has(item.canonicalUrl);
        const showLoadBtn = hubThreadBaseUrl && hubCount > 0 && !hasHubData;
        if (tree.total === 0 && !showLoadBtn) return '';
        const hubLink = hubThreadBaseUrl && hasHubData
          ? '<a href="' + safeUrl(hubThreadBaseUrl + '/social/') + '" target="_blank" rel="noopener noreferrer" class="text-[11px] opacity-70 hover:opacity-100 underline">View on Hub ↗</a>'
          : '';
        const loadBtn = showLoadBtn
          ? '<button type="button" data-action="load-hub-thread" data-item-id="' + esc(item.id) + '" data-canonical="' + esc(item.canonicalUrl) + '" class="text-xs px-2.5 py-1 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 font-medium">💬 Load ' + hubCount + ' live ' + (hubCount === 1 ? 'reply' : 'replies') + '</button>'
          : '';
        const header = tree.total > 0
          ? '<div class="flex items-center justify-between gap-2"><p class="text-xs font-bold opacity-80">💬 Thread (' + tree.total + ')</p>' + hubLink + '</div>'
          : '';
        const body = tree.total > 0 ? renderCommentTree(tree.roots, item.title || '', 0, isTemplate) : '';
        if (isTemplate) {
          return '<div class="tpl-comments">' + header + body + loadBtn + '</div>';
        }
        return '<div class="mt-3 mb-3 pt-2.5 border-t border-white/10 space-y-2">' + header + body + loadBtn + '</div>';
      }

      function renderThreadSection(item, isTemplate) {
        const inner = renderThreadSectionInner(item, isTemplate);
        return '<div class="wr-thread-slot" data-thread-item="' + esc(item.id) + '" data-thread-canonical="' + esc(item.canonicalUrl) + '" data-thread-template="' + (isTemplate ? '1' : '0') + '">' + inner + '</div>';
      }

      window.toggleLiveCommentThread = function(containerId, canonicalUrl) {
        const el = document.getElementById(containerId);
        if (!el) return;
        if (!el.classList.contains('hidden')) {
          el.classList.add('hidden');
          el.innerHTML = '';
          return;
        }
        el.classList.remove('hidden');
        const cfg = profile.commentConfig || {};
        if (cfg.provider === 'giscus' && cfg.giscusRepo) {
          const script = document.createElement('script');
          script.src = 'https://giscus.app/client.js';
          script.setAttribute('data-repo', cfg.giscusRepo);
          if (cfg.giscusRepoId) script.setAttribute('data-repo-id', cfg.giscusRepoId);
          script.setAttribute('data-category', cfg.giscusCategory || 'General');
          if (cfg.giscusCategoryId) script.setAttribute('data-category-id', cfg.giscusCategoryId);
          script.setAttribute('data-mapping', 'specific');
          script.setAttribute('data-term', canonicalUrl);
          script.setAttribute('data-reactions-enabled', '1');
          script.setAttribute('data-emit-metadata', '0');
          script.setAttribute('data-theme', template.light ? 'light' : 'dark');
          script.crossOrigin = 'anonymous';
          script.async = true;
          el.innerHTML = '';
          el.appendChild(script);
        } else if (cfg.provider === 'utterances' && cfg.giscusRepo) {
          const script = document.createElement('script');
          script.src = 'https://utteranc.es/client.js';
          script.setAttribute('repo', cfg.giscusRepo);
          script.setAttribute('issue-term', canonicalUrl);
          script.setAttribute('theme', template.light ? 'github-light' : 'github-dark');
          script.crossOrigin = 'anonymous';
          script.async = true;
          el.innerHTML = '';
          el.appendChild(script);
        } else {
          el.innerHTML = '<p class="text-xs opacity-75">Configure your GitHub repository in Circle Studio Publish Settings to enable live Giscus / Utterances threads.</p>';
        }
      };

      // Ring bars. Prev / Next / Random are baked in at publish; on click they re-read the ring's
      // hub so removed or hidden sites are skipped, falling back to the baked link on any failure.
      const webringBars = (connections.webrings || []).map((ring, ringIndex) => {
        const count = typeof ring.memberCount === 'number' ? ring.memberCount : 3;
        const homeHref = safeUrl(ring.directoryUrl || ring.hubUrl);
        const single = ring.prevSiteUrl && ring.prevSiteUrl === ring.nextSiteUrl;
        const navLink = (nav, href, label, extra) =>
          '<a href="' + safeUrl(href) + '" data-ring-nav="' + nav + '" data-ring-index="' + ringIndex + '"' + (extra || '') + ' rel="noopener noreferrer" class="hover:underline">' + label + '</a>';
        // Random lands on a member saved at publish (never the hub's JSON), so it still works
        // in the preview and when the hub can't be read
        const rotation = ringRotation(ring);
        const randomHref = rotation[0] || ring.directoryUrl;
        const links = count <= 1
          ? ''
          : single
            ? navLink('next', ring.nextSiteUrl, 'Neighbour →')
            : (ring.prevSiteUrl ? navLink('prev', ring.prevSiteUrl, '← Prev Site') : '') +
              (count > 2 && randomHref
                ? navLink('random', randomHref, 'Random', rotation.length ? ' data-ring-random="' + esc(rotation.join(' ')) + '"' : '')
                : '') +
              (ring.nextSiteUrl ? navLink('next', ring.nextSiteUrl, 'Next Site →') : '');
        return \`
        <div class="card-surface rounded-xl px-4 py-2.5 mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2">
            <span class="accent-soft px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-semibold">WEBRING</span>
            <a href="\${homeHref}" target="_blank" rel="noopener noreferrer" class="font-bold hover:underline">\${esc(ring.name)}</a>
            <span class="opacity-70 hidden sm:inline">— \${esc(ring.description || '')}</span>
          </div>
          <div class="flex items-center gap-3 font-medium">
            \${links}
            <a href="\${buildDeepLink('join-ring', ring.hubUrl, ring.name)}" class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30">Join Ring</a>
          </div>
        </div>
      \`;
      }).join('');

      // Hub-supplied addresses are untrusted: absolute https only, no credentials
      function ringSiteUrl(value) {
        try {
          const u = new URL(String(value || ''));
          if (u.protocol !== 'https:' || u.username || u.password) return null;
          return u.origin + u.pathname.replace(/\\/+$/, '');
        } catch (e) {
          return null;
        }
      }

      // The other members saved at publish, filtered like hub addresses
      function ringRotation(ring) {
        const me = ringSiteUrl(profile.siteUrl);
        const urls = [];
        (Array.isArray(ring.rotationUrls) ? ring.rotationUrls : []).forEach(function(value) {
          const url = ringSiteUrl(value);
          if (url && url !== me && urls.indexOf(url) === -1) urls.push(url);
        });
        return urls;
      }

      function pickRandom(list) {
        return list.length ? list[Math.floor(Math.random() * list.length)] : null;
      }

      async function fetchRingHub(hubUrl) {
        const controller = new AbortController();
        const timer = setTimeout(function() { controller.abort(); }, 2000);
        try {
          const res = await fetch(hubUrl, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller.signal });
          if (!res.ok) return null;
          const text = await res.text();
          if (text.length > 1000000) return null;
          const doc = JSON.parse(text);
          if (!doc || !Array.isArray(doc.members) || doc.status === 'closed') return null;
          return doc;
        } catch (e) {
          return null;
        } finally {
          clearTimeout(timer);
        }
      }

      root.addEventListener('click', async function(ev) {
        const anchor = ev.target && ev.target.closest ? ev.target.closest('a[data-ring-nav]') : null;
        if (!anchor) return;
        const ring = (connections.webrings || [])[Number(anchor.getAttribute('data-ring-index'))];
        const hubUrl = ring ? ringSiteUrl(ring.hubUrl) : null;
        if (!hubUrl) return;
        ev.preventDefault();
        const nav = anchor.getAttribute('data-ring-nav');
        const fallback = anchor.getAttribute('href');
        let target = null;
        const doc = await fetchRingHub(ring.hubUrl);
        if (doc) {
          const me = ringSiteUrl(profile.siteUrl);
          const rotation = [];
          doc.members.forEach(function(m) {
            const url = m ? ringSiteUrl(m.siteUrl) : null;
            if (url && (m.inRotation !== false || url === me) && rotation.indexOf(url) === -1) rotation.push(url);
          });
          const others = rotation.filter(function(u) { return u !== me; });
          const idx = rotation.indexOf(me);
          if (nav === 'random') {
            target = pickRandom(others);
          } else if (idx !== -1 && rotation.length > 1) {
            const step = nav === 'prev' ? -1 : 1;
            target = rotation[(idx + step + rotation.length) % rotation.length];
          }
        }
        if (!target && nav === 'random') target = pickRandom(ringRotation(ring));
        const destination = target || fallback;
        if (destination && destination.charAt(0) !== '#') window.location.assign(destination);
      });

      function renderPhotoCard(photo, album, extraClass) {
        const likes = getEndorsementsFor(photo.canonicalUrl);
        return \`
          <div class="card-surface rounded-xl overflow-hidden flex flex-col justify-between \${extraClass || ''}">
            <div>
              <a href="\${safeUrl(photo.url)}" target="_blank" rel="noopener noreferrer" data-lightbox data-photo-id="\${esc(photo.id)}" class="block aspect-[4/3] overflow-hidden bg-black/20">
                <img src="\${safeUrl(photo.thumbUrl || photo.url)}" alt="\${esc(photo.altText || photo.caption)}" class="w-full h-full object-cover hover:scale-105 transition-transform duration-300" />
              </a>
              <div class="p-3.5">
                \${photo.caption ? \`<p class="text-sm font-medium mb-1">\${esc(photo.caption)}</p>\` : ''}
                <div class="flex flex-wrap gap-1 mb-2">
                  \${(photo.tags || []).map(t => \`<span class="text-[11px] opacity-70">#\${esc(t)}</span>\`).join(' ')}
                </div>
                \${likes.length > 0 ? \`
                  <div class="text-[11px] opacity-80 bg-pink-500/10 border border-pink-500/20 rounded px-2 py-1 mb-2">
                    ♥ Liked/Shared by \${likes.map(l => esc(l.authorName)).join(', ')}
                  </div>
                \` : ''}
              </div>
            </div>
            <div class="px-3.5 pb-3 pt-1 flex items-center justify-between border-t border-white/10 text-xs">
              <a href="\${safeUrl(photo.canonicalUrl)}" class="opacity-60 hover:opacity-100" title="Canonical Schema Index">Index ID</a>
              <div class="flex gap-2">
                <a href="\${buildDeepLink('like', photo.canonicalUrl, photo.caption || album.title, photo.url, 'photo')}" class="px-2.5 py-1 rounded bg-pink-500/20 text-pink-300 hover:bg-pink-500/30 font-medium">♥ Like</a>
                <a href="\${buildDeepLink('share', photo.canonicalUrl, photo.caption || album.title, photo.url, 'photo')}" class="accent-soft px-2.5 py-1 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 font-medium">↻ Share</a>
              </div>
            </div>
          </div>
        \`;
      }

      function renderAlbum(album, style) {
        const carousel = style === 'carousel';
        const photosHtml = (album.photos || [])
          .map(photo => renderPhotoCard(photo, album, carousel ? 'shrink-0 w-64 snap-start' : ''))
          .join('');
        return \`
          <div class="mb-8">
            <div class="flex items-start justify-between gap-4 mb-3">
              <div class="min-w-0 flex-1">
                <h3 class="text-xl font-bold">\${esc(album.title)}</h3>
                \${album.description ? \`<div class="prose-block album-description text-sm opacity-90">\${renderMarkdown(album.description)}</div>\` : ''}
              </div>
              <a href="\${buildDeepLink('share', album.canonicalUrl, album.title, album.coverUrl, 'photo')}" class="accent-soft shrink-0 text-xs px-3 py-1 rounded-lg bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30">Share Album</a>
            </div>
            <div class="\${carousel ? 'flex gap-4 overflow-x-auto snap-x pb-2' : 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4'}">
              \${photosHtml}
            </div>
          </div>
        \`;
      }

      // Albums are posted to the feed unless turned off, and shown as a card unless set to expanded
      const albumPosted = (a) => a.postToFeed !== false;
      const albumShownExpanded = (a) => a.display === 'expanded';
      const albumCover = (a) => a.coverUrl || ((a.photos || [])[0] ? (a.photos[0].thumbUrl || a.photos[0].url) : '');
      const albumPhotoTotal = (a) => (a.photos || []).length;
      // "5 photos", and with more=true the count hidden behind the peek: "5 photos · +2 more"
      const albumPhotosLabel = (a, more) => {
        const n = albumPhotoTotal(a);
        return n + (n === 1 ? ' photo' : ' photos') + (more && n > 3 ? ' · +' + (n - 3) + ' more' : '');
      };
      const albumHref = (a) => a.pageUrl ? safeUrl(a.pageUrl) : '#photos';

      // Cover large on the left, two more photos stacked on the right, "+N" on the last tile
      function albumPeek(album) {
        const photos = album.photos || [];
        const cover = albumCover(album);
        // The two side tiles come from the photos that are not already the cover
        const side = photos.filter(p => (p.thumbUrl || p.url) !== cover && p.url !== cover).slice(0, 2).map(p => p.thumbUrl || p.url);
        const extra = photos.length - 3;
        const tiles = [];
        if (cover) tiles.push('<span class="album-tile album-tile-cover"><img src="' + safeUrl(cover) + '" alt="" loading="lazy" /></span>');
        side.forEach(function(src, i) {
          tiles.push('<span class="album-tile"><img src="' + safeUrl(src) + '" alt="" loading="lazy" />' +
            (extra > 0 && i === side.length - 1 ? '<span class="album-plus">+' + extra + '</span>' : '') + '</span>');
        });
        if (!tiles.length) tiles.push('<span class="album-tile album-tile-blank"></span>');
        return '<a href="' + albumHref(album) + '" class="album-peek album-peek-' + Math.min(tiles.length, 3) + '" data-album-link="' + esc(album.id) + '">' + tiles.join('') + '</a>';
      }

      function renderAlbumCard(album) {
        const cover = albumCover(album);
        return '<a class="album-card" href="' + albumHref(album) + '" data-album-link="' + esc(album.id) + '">' +
          '<span class="album-card-cover">' + (cover ? '<img src="' + safeUrl(cover) + '" alt="" loading="lazy" />' : '<span class="album-card-blank"></span>') + '</span>' +
          '<span class="album-card-title">' + esc(album.title) + '</span>' +
          '<span class="album-card-count">' + albumPhotosLabel(album, false) + '</span></a>';
      }

      function renderAlbumPost(album) {
        const whenHtml = relTimeTag(album.createdAt);
        const when = whenHtml ? ' · ' + whenHtml : '';
        return '<div class="card-surface rounded-xl p-4 md:col-span-2 album-post">' +
          '<p class="text-xs opacity-70 mb-2">' + esc(profile.displayName) + ' posted an album' + when + '</p>' +
          albumPeek(album) +
          '<p class="font-bold mt-2">' + esc(album.title) + '</p>' +
          '<a href="' + albumHref(album) + '" class="text-sm underline">Open album →</a></div>';
      }

      // Items plus posted albums, newest first. Albums count as posts, so a kind filter without posts leaves them out.
      function timelineEntries(list, kinds, limit) {
        const wanted = !kinds || !kinds.length || kinds.indexOf('post') !== -1;
        let entries = kinds && kinds.length ? list.filter(i => kinds.indexOf(i.type) !== -1) : list.slice();
        if (wanted) {
          allAlbums.filter(albumPosted).forEach(function(a) {
            entries.push({ type: 'album', id: 'album-' + a.id, createdAt: a.createdAt, album: a });
          });
        }
        const time = (e) => { const t = Date.parse(e.createdAt); return isNaN(t) ? 0 : t; };
        entries = entries.map((e, i) => ({ e: e, i: i })).sort((x, y) => (time(y.e) - time(x.e)) || (x.i - y.i)).map(x => x.e);
        return limit ? entries.slice(0, limit) : entries;
      }

      // A post whose title is just its opening Markdown heading shows the heading only
      function titleIsOpeningHeading(item) {
        if (item.type !== 'post') return false;
        const first = String(item.commentary || '').trim().split('\\n')[0];
        return /^#{1,6}\\s/.test(first) && markdownToPlainText(first) === item.title;
      }

      // "edited" next to an item that changed after it was first published
      function editedNote(item) {
        const d = item.updatedAt ? new Date(item.updatedAt) : null;
        if (!d || isNaN(d.getTime())) return '';
        return ' • <span class="item-edited" title="Edited ' + esc(d.toLocaleString()) + '">edited</span>';
      }

      // Events and asks/offers are posts with optional event / listing details
      function eventWhen(ev) {
        var s = new Date(ev.startsAt);
        var e = ev.endsAt ? new Date(ev.endsAt) : null;
        if (isNaN(s.getTime())) return '';
        if (ev.allDay) {
          var o = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' };
          return s.toLocaleDateString(undefined, o) + (e && String(ev.endsAt).slice(0, 10) !== String(ev.startsAt).slice(0, 10) ? ' – ' + e.toLocaleDateString(undefined, o) : ' (all day)');
        }
        var t = s.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
        if (!e || isNaN(e.getTime())) return t;
        return t + ' – ' + (e.toDateString() === s.toDateString()
          ? e.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
          : e.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
      }
      function eventBlock(item) {
        var ev = item.type === 'post' && item.event && typeof item.event === 'object' ? item.event : null;
        if (!ev || !ev.startsAt) return '';
        return '<div class="item-event text-sm rounded-lg px-3 py-2 mb-3 bg-cyan-500/10 border border-cyan-500/30">' +
          '<p>📅 ' + esc(eventWhen(ev)) + '</p>' +
          (ev.location ? '<p>📍 ' + esc(ev.location) + '</p>' : '') +
          (ev.url ? '<p>🔗 <a href="' + safeUrl(ev.url) + '" target="_blank" rel="noopener noreferrer" class="underline">Event link</a></p>' : '') +
          '</div>';
      }
      function vouchBlock(item) {
        var v = item.type === 'post' && item.vouch && typeof item.vouch === 'object' ? item.vouch : null;
        if (!v || !v.subjectDid || !v.subjectSiteUrl) return '';
        var name = v.subjectName || '';
        if (!name && Array.isArray(connections && connections.friends)) {
          var f = connections.friends.find(function (c) { return c.did === v.subjectDid || String(c.siteUrl || '').replace(/[/]+$/, '') === String(v.subjectSiteUrl).replace(/[/]+$/, ''); });
          if (f && f.displayName) name = f.displayName;
        }
        if (!name) {
          try { name = new URL(v.subjectSiteUrl).hostname; } catch (e) { name = v.subjectDid; }
        }
        var detail = v.kind === 'skill' ? 'skill: ' + (v.skill || '') : v.kind === 'worked-with' ? 'worked with' : 'met';
        return '<div class="item-vouch text-sm rounded-lg px-3 py-2 mb-3 bg-teal-500/10 border border-teal-500/30">' +
          '<p>🤝 Vouches for <a href="' + safeUrl(v.subjectSiteUrl) + '" target="_blank" rel="noopener noreferrer" class="underline font-semibold">' + esc(name) + '</a>: ' + esc(detail) + '</p>' +
          '</div>';
      }
      function postLabel(item) {
        if (item.type === 'post' && item.event) return '📅 Event';
        if (item.type === 'post' && item.listing) {
          return (item.listing.kind === 'ask' ? '🙋 Ask' : '🎁 Offer') + (item.listing.status === 'closed' ? ' · closed' : '');
        }
        if (item.type === 'post' && item.vouch) return '🤝 Vouch';
        return item.type === 'post' ? '📝 Wall Post' : String(item.type);
      }

      function renderItem(item) {
        const badgeColor = item.type === 'post'
          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
          : item.type === 'like'
          ? 'bg-pink-500/20 text-pink-300'
          : item.type === 'recommendation'
          ? 'bg-amber-500/20 text-amber-300'
          : item.type === 'comment'
          ? 'bg-purple-500/20 text-purple-300'
          : 'bg-sky-500/20 text-sky-300';
        const endorsements = getEndorsementsFor(item.canonicalUrl).filter(e => e.type !== 'comment');
        const isSelfPost = item.type === 'post' && (!item.targetUrl || item.targetUrl === item.canonicalUrl);
        const postHref = item.type === 'post' && item.pageUrl ? item.pageUrl : '';
        const liveContainerId = 'live-comments-' + esc(item.id);
        const hasLiveProvider = Boolean(profile.commentConfig && (profile.commentConfig.provider === 'giscus' || profile.commentConfig.provider === 'utterances') && profile.commentConfig.giscusRepo);

        return \`
          <div class="card-surface rounded-xl p-4 flex flex-col justify-between \${item.type === 'post' ? 'md:col-span-2' : ''}">
            <div>
              <div class="flex items-center justify-between gap-2 mb-2">
                <span class="text-xs uppercase tracking-wider font-bold px-2.5 py-0.5 rounded-full \${badgeColor}">\${esc(postLabel(item))}</span>
                <span class="text-xs opacity-60">\${relTimeTag(item.createdAt)}\${item.createdAt && item.category ? ' · ' : ''}\${esc(item.category)} \${item.rating && item.type !== 'post' && item.type !== 'comment' ? '• ' + '★'.repeat(Math.min(5, Math.max(1, Number(item.rating) || 5))) : ''}\${editedNote(item)}</span>
              </div>
              \${item.mediaUrl ? \`<img src="\${safeUrl(item.mediaUrl)}" alt="\${esc(item.title)}" class="w-full \${item.type === 'post' ? 'max-h-80' : 'h-40'} object-cover rounded-lg mb-3" />\` : ''}
              \${titleIsOpeningHeading(item) ? '' : \`<h4 class="font-bold text-base mb-1">
                \${isSelfPost ? (postHref ? \`<a href="\${safeUrl(postHref)}" data-post-link="\${esc(item.id)}" class="hover:underline">\${esc(item.title)}</a>\` : \`<span>\${esc(item.title)}</span>\`) : \`<a href="\${safeUrl(item.targetUrl)}" target="_blank" rel="noopener noreferrer" class="hover:underline">\${esc(item.title)} ↗</a>\`}
              </h4>\`}
              \${item.targetAuthorName ? \`<p class="text-xs opacity-70 mb-2">\${item.type === 'comment' ? 'Replying to' : 'Source'}: <a href="\${safeUrl(item.targetAuthorUrl || item.targetUrl)}" target="_blank" rel="noopener noreferrer" class="underline">\${esc(item.targetAuthorName)}</a></p>\` : ''}
              \${eventBlock(item)}
              \${vouchBlock(item)}
              \${item.commentary ? \`<div class="prose-block post-body text-sm opacity-90 mb-3">\${renderMarkdown(item.commentary)}</div>\` : ''}
              <div class="flex flex-wrap gap-1.5 mb-3">
                \${(item.tags || []).map(t => \`<span class="text-xs px-2 py-0.5 rounded bg-white/5 opacity-75">#\${esc(t)}</span>\`).join('')}
              </div>
              \${endorsements.length > 0 ? \`
                <div class="text-xs opacity-85 bg-emerald-500/10 border border-emerald-500/20 rounded px-2.5 py-1.5 mb-3">
                  ↻ Endorsed by \${endorsements.map(e => esc(e.authorName)).join(', ')}
                </div>
              \` : ''}
              \${renderThreadSection(item, false)}
              <div id="\${liveContainerId}" class="hidden mt-3 mb-3 p-3 rounded-xl bg-black/30 border border-indigo-500/30"></div>
            </div>
            <div class="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="flex items-center gap-3">
                \${postHref ? \`<a href="\${safeUrl(postHref)}" data-post-link="\${esc(item.id)}" class="opacity-70 hover:opacity-100 font-medium">Permalink</a>\` : ''}
                <a href="\${safeUrl(item.canonicalUrl)}" class="opacity-60 hover:opacity-100">Schema URI</a>
                <button type="button" data-open-post="\${esc(item.id)}" class="opacity-70 hover:opacity-100 font-medium" aria-label="Open post">⤢ Open</button>
              </span>
              <div class="flex flex-wrap gap-2">
                <a href="\${buildDeepLink('like', item.canonicalUrl, item.title, item.mediaUrl, item.category)}" class="px-2.5 py-1 rounded bg-pink-500/20 text-pink-300 hover:bg-pink-500/30 font-medium">♥ Like</a>
                <a href="\${buildDeepLink('comment', item.canonicalUrl, item.title, item.mediaUrl, 'comment')}" class="px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 font-medium">💬 Comment</a>
                <a href="\${buildDeepLink('share', item.targetUrl, item.title, item.mediaUrl, item.category)}" class="accent-soft px-2.5 py-1 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 font-medium">↻ Re-Share</a>
                \${hasLiveProvider ? \`<button data-container="\${liveContainerId}" data-canonical="\${esc(item.canonicalUrl)}" data-action="live-thread" class="px-2.5 py-1 rounded bg-purple-500/20 text-purple-300 hover:bg-purple-500/30 font-medium">💬 Live Thread</button>\` : ''}
              </div>
            </div>
          </div>
        \`;
      }

      // Friends' avatars only from their own site over https; otherwise a local placeholder (src/shared/avatar.ts)
${AVATAR_PAGE_SCRIPT}
      function renderFriend(friend) {
        return \`
          <a href="\${safeUrl(friend.siteUrl)}" target="_blank" rel="noopener noreferrer" class="card-surface rounded-xl p-3.5 flex items-center gap-3 hover:border-indigo-400/50 transition">
            <img src="\${esc(safeAvatarUrl(friend.avatarUrl, friend.siteUrl) || localAvatarDataUri(friend.siteUrl))}" referrerpolicy="no-referrer" alt="" class="w-12 h-12 rounded-full object-cover border border-white/20" />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 min-w-0">
                <h4 class="font-bold text-sm truncate">\${esc(friend.displayName)}</h4>
                \${friend.isAgent ? \`<span class="wr-agent-badge shrink-0" role="note" aria-label="Agent-managed profile" title="This profile is managed by an AI agent"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg><span>Agent</span></span>\` : ''}
              </div>
              <p class="text-xs opacity-70 truncate">\${esc(friend.siteUrl)}</p>
              <div class="flex flex-wrap gap-1 mt-1">
                \${(friend.relationship || []).map(rel => \`<span class="accent-soft text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">\${esc(rel)}</span>\`).join('')}
              </div>
            </div>
          </a>
        \`;
      }

      function renderAdSlot(slotId, label) {
        const adsCfg = profile.adsAddon;
        if (!adsCfg || !adsCfg.enabled || !adsCfg.publisherId || !/^[0-9]{5,20}$/.test(String(slotId || '').trim())) {
          return '';
        }
        const cleanClient = esc(adsCfg.publisherId);
        const cleanSlot = esc(String(slotId).trim());
        return \`
          <div class="card-surface rounded-xl p-3 mb-8 text-center overflow-hidden" data-ad-position="\${esc(label)}">
            <p class="text-[10px] uppercase tracking-wider opacity-50 mb-1.5">Sponsored • \${esc(label)}</p>
            <ins class="adsbygoogle"
                 style="display:block"
                 data-ad-client="\${cleanClient}"
                 data-ad-slot="\${cleanSlot}"
                 data-ad-format="auto"
                 data-full-width-responsive="true"></ins>
          </div>
        \`;
      }

      const headerAdHtml = renderAdSlot(profile.adsAddon && profile.adsAddon.headerSlotId, 'Profile Banner Slot');
      const inFeedAdHtml = renderAdSlot(profile.adsAddon && profile.adsAddon.inFeedSlotId, 'In-Feed Slot');
      const footerAdHtml = renderAdSlot(profile.adsAddon && profile.adsAddon.footerSlotId, 'Footer Slot');

      // Page blocks (Site Design). A block's title replaces the default heading; an empty title hides it.
      let photosAnchorUsed = false;
      function section(block, defaultTitle, inner) {
        const title = typeof block.title === 'string' ? block.title : defaultTitle;
        // The first albums section is where "Albums" links from friends land
        const anchorId = block.type === 'albums' && !photosAnchorUsed ? (photosAnchorUsed = true, ' id="photos"') : '';
        return '<section class="mb-12"' + anchorId + ' data-block="' + esc(block.type) + '">' +
          (title ? '<h2 class="text-2xl font-bold mb-4 flex items-center gap-2">' + esc(title) + '</h2>' : '') +
          inner + '</section>';
      }
      const emptyNote = (text) => '<p class="opacity-60 text-sm">' + esc(text) + '</p>';
      const allItems = items.items || [];
      const allAlbums = albums.albums || [];
      const allFriends = connections.friends || [];
      const linkButtons = (links, rel) => '<div class="flex flex-wrap gap-3">' + (links || [])
        .filter(l => l && l.url)
        .map(l => '<a href="' + safeUrl(l.url) + '" target="_blank" rel="noopener noreferrer' + (rel ? ' ' + rel : '') + '" class="accent-solid px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow">' + esc(l.label || l.url) + '</a>')
        .join('') + '</div>';
      const commentCfg = profile.commentConfig || {};
      const hasGuestbook = (commentCfg.provider === 'giscus' || commentCfg.provider === 'utterances') && commentCfg.giscusRepo;

      // The guestbook is a page-wide comment thread, loaded only when a visitor asks for it
      window.openGuestbook = function() {
        window.toggleLiveCommentThread('guestbook-thread', profile.siteUrl + '#guestbook');
      };
      // The page has no inline event handlers (its CSP forbids them): buttons say what they do in data-action
      document.addEventListener('click', function(ev) {
        const button = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
        if (!button) return;
        const action = button.getAttribute('data-action');
        if (action === 'live-thread') {
          window.toggleLiveCommentThread(button.getAttribute('data-container'), button.getAttribute('data-canonical'));
        } else if (action === 'load-hub-thread') {
          loadHubThreadForItem(button.getAttribute('data-item-id'), button.getAttribute('data-canonical'), button);
        } else if (action === 'guestbook') {
          window.openGuestbook();
        } else if (action === 'copy-share-link') {
          const url = button.getAttribute('data-url') || window.location.href;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(function() {
              const prev = button.textContent;
              button.textContent = '✓ Copied';
              setTimeout(function() { button.textContent = prev; }, 1800);
            }).catch(function() {});
          }
        } else if (action === 'native-share') {
          const url = button.getAttribute('data-url') || window.location.href;
          const title = button.getAttribute('data-title') || document.title;
          if (navigator.share) {
            navigator.share({ title: title, url: url }).catch(function() {});
          }
        }
      });

      const blockRenderers = {
        albums: (b) => {
          const ids = b.options && Array.isArray(b.options.albumIds) && b.options.albumIds.length ? b.options.albumIds : null;
          const list = ids ? allAlbums.filter(a => ids.includes(a.id)) : allAlbums;
          const carousel = b.options && b.options.style === 'carousel';
          const cards = list.filter(a => !albumShownExpanded(a));
          const cardsHtml = cards.length
            ? '<div class="mb-8 ' + (carousel ? 'flex gap-4 overflow-x-auto snap-x pb-2 album-cards-row' : 'grid grid-cols-2 md:grid-cols-3 gap-4 album-cards-grid') + '">' + cards.map(renderAlbumCard).join('') + '</div>'
            : '';
          const html = cardsHtml + list.filter(albumShownExpanded).map(a => renderAlbum(a, b.options && b.options.style)).join('');
          return section(b, '📸 Photo Albums', html || emptyNote('No photo albums published yet.'));
        },
        items: (b) => {
          const kinds = b.options && Array.isArray(b.options.kinds) ? b.options.kinds : null;
          const list = timelineEntries(allItems, kinds, b.options && b.options.limit);
          return section(b, '✨ Shared Items & Things I Like',
            '<div class="grid grid-cols-1 md:grid-cols-2 gap-4">' + (list.map(i => i.type === 'album' ? renderAlbumPost(i.album) : renderItem(i)).join('') || emptyNote('Nothing shared here yet.')) + '</div>');
        },
        friends: (b) => allFriends.length
          ? section(b, '🤝 Friends & Connections (' + allFriends.length + ')',
              '<div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">' + allFriends.map(renderFriend).join('') + '</div>')
          : '',
        text: (b) => {
          const markdown = b.options && b.options.markdown;
          return markdown ? section(b, '', '<div class="card-surface rounded-xl p-5 prose-block">' + renderMarkdown(markdown) + '</div>') : '';
        },
        image: (b) => {
          const o = b.options || {};
          if (!o.url) return '';
          const img = '<img src="' + safeUrl(o.url) + '" alt="' + esc(o.alt || '') + '" class="w-full rounded-xl object-cover" />';
          const linked = o.link ? '<a href="' + safeUrl(o.link) + '" target="_blank" rel="noopener noreferrer">' + img + '</a>' : img;
          return section(b, '', '<figure class="card-surface rounded-xl overflow-hidden p-2">' + linked +
            (o.caption ? '<figcaption class="text-sm opacity-80 px-2 pt-2 pb-1">' + esc(o.caption) + '</figcaption>' : '') + '</figure>');
        },
        links: (b) => (b.options && (b.options.links || []).length) ? section(b, '', linkButtons(b.options.links, '')) : '',
        featured: (b) => {
          const target = b.options && b.options.canonicalUrl;
          if (!target) return '';
          const item = allItems.find(i => i.canonicalUrl === target);
          if (item) return section(b, '⭐ Featured', '<div class="grid grid-cols-1 md:grid-cols-2 gap-4">' + renderItem(item) + '</div>');
          const album = allAlbums.find(a => a.canonicalUrl === target);
          if (album) return section(b, '⭐ Featured', '<div class="grid grid-cols-2 md:grid-cols-3 gap-4">' + renderAlbumCard(album) + '</div>');
          for (const a of allAlbums) {
            const photo = (a.photos || []).find(p => p.canonicalUrl === target);
            if (photo) return section(b, '⭐ Featured', '<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">' + renderPhotoCard(photo, a, '') + '</div>');
          }
          return '';
        },
        contact: (b) => (b.options && (b.options.entries || []).length) ? section(b, '✉️ Contact & Elsewhere', linkButtons(b.options.entries, 'me')) : '',
        rings: (b) => {
          const rings = (connections.webrings || []).filter(r => r && r.name && (r.directoryUrl || r.hubUrl));
          if (!rings.length) return '';
          const cards = rings.map(r => {
            const href = safeUrl(r.directoryUrl || r.hubUrl);
            const count = typeof r.memberCount === 'number' && r.memberCount > 0 ? r.memberCount + ' member' + (r.memberCount === 1 ? '' : 's') : '';
            return '<a href="' + href + '" target="_blank" rel="noopener noreferrer" class="card-surface rounded-xl p-4 block hover:opacity-90">' +
              '<span class="accent-soft text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-semibold">WEBRING</span>' +
              '<h3 class="font-bold mt-2">' + esc(r.name) + '</h3>' +
              (r.description ? '<p class="text-sm opacity-80 mt-1">' + esc(r.description) + '</p>' : '') +
              (count ? '<p class="text-xs opacity-60 mt-2">' + count + '</p>' : '') +
            '</a>';
          }).join('');
          return section(b, '🔗 Webrings (' + rings.length + ')', '<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">' + cards + '</div>');
        },
        guestbook: (b) => hasGuestbook
          ? section(b, '📖 Guestbook', '<div class="card-surface rounded-xl p-4"><button data-action="guestbook" class="accent-solid px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold">Open Guestbook</button><div id="guestbook-thread" class="hidden mt-3"></div></div>')
          : '',
      };

      const layout = Array.isArray(profile.layout) ? profile.layout : DEFAULT_LAYOUT;
      const visibleBlocks = layout
        .filter(b => b && b.visible !== false && Object.prototype.hasOwnProperty.call(blockRenderers, b.type));
      const renderedBlocks = visibleBlocks
        .map(b => blockRenderers[b.type](b))
        .filter(Boolean);
      // The in-feed ad slot goes after the first block, as it did between albums and items
      const blocksHtml = renderedBlocks.length
        ? renderedBlocks[0] + inFeedAdHtml + renderedBlocks.slice(1).join('')
        : inFeedAdHtml;

      // Older posts: items.json holds the recent window; signed monthly archives hold the rest and
      // load on request (in the preview they're embedded, since it can't fetch)
      const archiveMonths = items.archive && Array.isArray(items.archive.months)
        ? items.archive.months.filter(m => m && /^\\/?api\\/archive\\/items-\\d{4}-\\d{2}\\.json$/.test(String(m.url)) && /^\\d{4}-\\d{2}$/.test(String(m.month)))
        : [];
      const monthLabel = (month) => {
        const d = new Date(month + '-01T00:00:00Z');
        return isNaN(d.getTime()) ? month : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
      };
      const showsItems = visibleBlocks.some(b => b.type === 'items');
      const olderPostsHtml = archiveMonths.length && showsItems
        ? '<section class="mb-12 older-posts" data-archive><h2 class="text-2xl font-bold mb-4">Older posts</h2>' +
          '<div class="flex flex-wrap gap-2">' + archiveMonths.map(m =>
            '<button type="button" class="older-month px-3 py-1.5 rounded-lg card-surface text-sm" data-archive-url="' + esc(m.url) + '" data-archive-label="' + esc(monthLabel(m.month)) + '">' +
            esc(monthLabel(m.month)) + ' <span class="opacity-60">(' + (Number(m.count) || 0) + ')</span></button>').join('') +
          '</div><div class="older-list mt-4" data-archive-list></div></section>'
        : '';
      const archiveView = { renderItem: renderItem, wrapClass: 'grid grid-cols-1 md:grid-cols-2 gap-4' };

      const webringLogoUrl = ${JSON.stringify(webringLogoDataUri)};
      const footerHtml = \`
        <footer class="text-center text-xs opacity-60 pt-8 border-t border-white/10">
          <p class="inline-flex items-center justify-center gap-2">\${webringLogoUrl ? \`<img class="wr-site-logo wr-site-logo-sm" src="\${esc(webringLogoUrl)}" alt="Webring" title="Webring Social Media Site" />\` : ''}<code>\${esc(profile.did)}</code></p>
        </footer>\`;

      // An album's own page: just the album, no profile layout
      function renderAlbumPage(album) {
        const back = '<a href="./" class="text-sm underline opacity-80 hover:opacity-100">← Back to ' + esc(profile.displayName) + '\\'s page</a>';
        if (!album) return '<div class="mb-8">' + back + '</div>' + emptyNote('This album is no longer available.');
        const photos = (album.photos || []).map(photo => renderPhotoCard(photo, album, '')).join('');
        return '<div class="mb-6">' + back + '</div>' +
          '<div class="flex items-start justify-between gap-4 mb-4">' +
            '<div class="min-w-0 flex-1"><h1 class="text-2xl sm:text-3xl font-extrabold">' + esc(album.title) + '</h1>' +
            (album.description ? '<div class="prose-block album-description text-sm opacity-90">' + renderMarkdown(album.description) + '</div>' : '') +
            '<p class="text-xs opacity-70 mt-1">' + albumPhotosLabel(album) + '</p></div>' +
            '<a href="' + buildDeepLink('share', album.canonicalUrl, album.title, album.coverUrl, 'photo') + '" class="accent-soft shrink-0 text-xs px-3 py-1 rounded-lg bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30">↻ Share album</a>' +
          '</div>' +
          (photos ? '<div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 mb-8">' + photos + '</div>' : emptyNote('No photos yet.')) +
          footerHtml;
      }

      if (typeof window !== 'undefined' && typeof setInterval === 'function') {
        setInterval(function () {
          document.querySelectorAll('time.rel-time[data-iso]').forEach(function (el) {
            const iso = el.getAttribute('data-iso') || '';
            const rel = formatRelativeTime(iso);
            if (rel && el.textContent !== rel) el.textContent = rel;
          });
        }, 60000);
      }

      // A post's own shareable page: full article, social share bar, and subtle Circle Studio footer
      function renderPostPage(item) {
        const back = '<a href="./" class="text-sm underline opacity-80 hover:opacity-100">← Back to ' + esc(profile.displayName) + '\\'s page</a>';
        if (!item) return '<div class="mb-8">' + back + '</div>' + emptyNote('This post is no longer available.');
        const baseSite = String(profile.siteUrl || '').replace(/\\/+$/, '');
        const shareUrl = item.pageUrl && baseSite ? (baseSite + '/' + item.pageUrl.replace(/^\\/+/, '')) : window.location.href;
        const shareText = item.title + ' — ' + profile.displayName;
        const encUrl = encodeURIComponent(shareUrl);
        const encText = encodeURIComponent(shareText);
        const encCombined = encodeURIComponent(shareText + ' ' + shareUrl);
        const endorsements = getEndorsementsFor(item.canonicalUrl).filter(e => e.type !== 'comment');
        const liveContainerId = 'live-comments-' + esc(item.id);
        const hasLiveProvider = Boolean(profile.commentConfig && (profile.commentConfig.provider === 'giscus' || profile.commentConfig.provider === 'utterances') && profile.commentConfig.giscusRepo);
        const rawHandle = String(profile.handle || '').trim();
        const handleStr = rawHandle ? (rawHandle.startsWith('@') ? rawHandle : '@' + rawHandle) : '';
        const nativeShareBtn = (typeof navigator !== 'undefined' && typeof navigator.share === 'function')
          ? '<button type="button" data-action="native-share" data-url="' + esc(shareUrl) + '" data-title="' + esc(shareText) + '" class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium">Share…</button>'
          : '';
        const shareBar =
          '<div class="mt-6 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs">' +
            '<div class="flex flex-wrap items-center gap-2">' +
              '<span class="opacity-70 font-semibold">Share:</span>' +
              '<button type="button" data-action="copy-share-link" data-url="' + esc(shareUrl) + '" class="px-2.5 py-1 rounded-lg bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30 font-medium">Copy link</button>' +
              nativeShareBtn +
              '<a href="https://bsky.app/intent/compose?text=' + encCombined + '" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15">Bluesky</a>' +
              '<a href="https://mastodonshare.com/?text=' + encText + '&url=' + encUrl + '" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15">Mastodon</a>' +
              '<a href="https://x.com/intent/post?text=' + encText + '&url=' + encUrl + '" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15">X</a>' +
              '<a href="https://www.facebook.com/sharer/sharer.php?u=' + encUrl + '" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15">Facebook</a>' +
              '<a href="https://www.linkedin.com/sharing/share-offsite/?url=' + encUrl + '" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15">LinkedIn</a>' +
            '</div>' +
            '<div class="flex flex-wrap gap-2">' +
              '<a href="' + buildDeepLink('like', item.canonicalUrl, item.title, item.mediaUrl, item.category) + '" class="px-2.5 py-1 rounded bg-pink-500/20 text-pink-300 hover:bg-pink-500/30 font-medium">♥ Like</a>' +
              '<a href="' + buildDeepLink('comment', item.canonicalUrl, item.title, item.mediaUrl, 'comment') + '" class="px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 font-medium">💬 Comment</a>' +
              '<a href="' + buildDeepLink('share', item.canonicalUrl, item.title, item.mediaUrl, item.category) + '" class="accent-soft px-2.5 py-1 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 font-medium">↻ Re-Share</a>' +
              (hasLiveProvider ? '<button type="button" data-container="' + liveContainerId + '" data-canonical="' + esc(item.canonicalUrl) + '" data-action="live-thread" class="px-2.5 py-1 rounded bg-purple-500/20 text-purple-300 hover:bg-purple-500/30 font-medium">💬 Live Thread</button>' : '') +
            '</div>' +
          '</div>';
        const ctaFooter =
          '<footer class="mt-8 pt-4 border-t border-white/10 text-center text-xs opacity-75">' +
            'Shared from <a href="./" class="underline hover:opacity-100">' + esc(profile.displayName) + '\\'s Webring</a>: ' +
            '<a href="https://studio.lines2code.com" target="_blank" rel="noopener noreferrer" class="underline font-semibold hover:opacity-100">Get Circle Studio</a>' +
          '</footer>';
        return '<div class="max-w-3xl mx-auto">' +
          '<nav aria-label="Breadcrumb" class="mb-5 flex items-center justify-between gap-4">' +
            back +
            '<a href="' + buildDeepLink('friend', profile.siteUrl, profile.displayName, profile.avatarUrl) + '" class="accent-solid px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs">Follow+</a>' +
          '</nav>' +
          '<article class="card-surface rounded-2xl p-6 sm:p-8 shadow-xl">' +
            '<header class="flex items-center gap-3 pb-4 mb-5 border-b border-white/10">' +
              (profile.avatarUrl ? '<a href="./"><img src="' + safeUrl(profile.avatarUrl) + '" alt="' + esc(profile.displayName) + '" class="profile-avatar w-11 h-11 rounded-xl object-cover border border-white/20 shrink-0" /></a>' : '') +
              '<div class="min-w-0">' +
                '<div class="flex flex-wrap items-center gap-2">' +
                  '<a href="./" class="font-bold text-sm hover:underline">' + esc(profile.displayName) + '</a>' +
                  (handleStr ? '<span class="text-xs opacity-70">' + esc(handleStr) + '</span>' : '') +
                '</div>' +
                '<div class="text-xs opacity-65">' + relTimeTag(item.createdAt) + (item.category ? ' · ' + esc(item.category) : '') + editedNote(item) + '</div>' +
              '</div>' +
            '</header>' +
            '<h1 class="text-2xl sm:text-3xl font-extrabold mb-4">' + esc(item.title) + '</h1>' +
            (item.mediaUrl ? '<figure class="mb-5"><img src="' + safeUrl(item.mediaUrl) + '" alt="' + esc(item.title) + '" class="w-full max-h-[32rem] object-cover rounded-xl" /></figure>' : '') +
            eventBlock(item) +
            vouchBlock(item) +
            (item.commentary ? '<div class="prose-block post-body text-base leading-relaxed opacity-95 mb-5">' + renderMarkdown(item.commentary) + '</div>' : '') +
            ((item.tags || []).length ? '<div class="flex flex-wrap gap-1.5 mb-4">' + (item.tags || []).map(t => '<span class="text-xs px-2.5 py-0.5 rounded bg-white/5 opacity-80">#' + esc(t) + '</span>').join('') + '</div>' : '') +
            (endorsements.length > 0 ? '<div class="text-xs opacity-85 bg-emerald-500/10 border border-emerald-500/20 rounded px-3 py-2 mb-4">↻ Endorsed by ' + endorsements.map(e => esc(e.authorName)).join(', ') + '</div>' : '') +
            renderThreadSection(item, true) +
            '<div id="' + liveContainerId + '" class="hidden mt-3 mb-3 p-3 rounded-xl bg-black/30 border border-indigo-500/30"></div>' +
            shareBar +
          '</article>' +
          ctaFooter +
        '</div>';
      }

      if (window.__WEBRING_ALBUM_ID__) {
        root.innerHTML = renderAlbumPage(allAlbums.find(a => a.id === window.__WEBRING_ALBUM_ID__));
      } else if (window.__WEBRING_POST_ID__) {
        root.innerHTML = renderPostPage(allItems.find(i => i.id === window.__WEBRING_POST_ID__));
      } else if (template.shell !== 'stack') {
        root.innerHTML = renderTemplatePage({
          shell: template.shell, profile, albums: allAlbums, items: allItems, friends: allFriends,
          endorsementCount: (connections.endorsements || []).length, layout: visibleBlocks,
          blockRenderers, section, emptyNote, albumHref, albumCover, albumShownExpanded, albumPhotoTotal, albumPhotosLabel, albumPeek, renderAlbumPost, timelineEntries, esc, safeUrl, buildDeepLink, getEndorsementsFor, getCommentsFor, getCommentTreeFor, renderThreadSection, renderMarkdown, markdownToPlainText, relTimeTag,
          hasLiveProvider: Boolean((commentCfg.provider === 'giscus' || commentCfg.provider === 'utterances') && commentCfg.giscusRepo),
          webringBars, headerAdHtml, inFeedAdHtml, footerAdHtml, footerHtml, olderPostsHtml, archiveView, webringLogoUrl
        });
      } else {
        const effectiveBannerUrl = profile.bannerUrl || profile.mobileBannerUrl || '';
        const stackHasBannerAndAvatar = Boolean(effectiveBannerUrl && profile.avatarUrl);
        const stackRawHandle = String(profile.handle || '').trim();
        const stackHandle = stackRawHandle ? (stackRawHandle.startsWith('@') ? stackRawHandle : '@' + stackRawHandle) : '';
        const stackHasMeta = Boolean(profile.location || profile.atprotoHandle || (profile.customLinks && profile.customLinks.length));
        const stackHasBody = Boolean(profile.bio || (profile.interests && profile.interests.length) || stackHasMeta);
        const rawStructure = profile.appearance && profile.appearance.pageStructure;
        const activeStructure = ALLOWED_STRUCTURES.includes(rawStructure) ? rawStructure : 'single';
        let stackContentHtml = blocksHtml + olderPostsHtml;
        if (activeStructure !== 'single') {
          const mainRendered = visibleBlocks
            .filter(b => b.region !== 'aside')
            .map(b => blockRenderers[b.type](b))
            .filter(Boolean);
          const asideRendered = visibleBlocks
            .filter(b => b.region === 'aside')
            .map(b => blockRenderers[b.type](b))
            .filter(Boolean);
          const withAd = (parts) => parts.length ? parts[0] + inFeedAdHtml + parts.slice(1).join('') : '';
          let mainHtml = mainRendered.length ? withAd(mainRendered) : '';
          let asideHtml = asideRendered.length ? (!mainRendered.length ? withAd(asideRendered) : asideRendered.join('')) : '';
          if (olderPostsHtml) {
            if (mainHtml || !asideHtml) mainHtml += olderPostsHtml;
            else asideHtml += olderPostsHtml;
          }
          if (mainHtml && asideHtml) {
            stackContentHtml =
              '<div class="page-columns page-columns-' + activeStructure + '" data-structure="' + activeStructure + '">' +
                '<main class="page-col-main" data-region="main">' + mainHtml + '</main>' +
                '<aside class="page-col-aside" data-region="aside">' + asideHtml + '</aside>' +
              '</div>';
          } else if (mainHtml) {
            stackContentHtml =
              '<div class="page-columns" data-structure="' + activeStructure + '">' +
                '<main class="page-col-main" data-region="main">' + mainHtml + '</main>' +
              '</div>';
          } else if (asideHtml) {
            stackContentHtml =
              '<div class="page-columns" data-structure="' + activeStructure + '">' +
                '<aside class="page-col-aside" data-region="aside">' + asideHtml + '</aside>' +
              '</div>';
          } else {
            stackContentHtml = inFeedAdHtml;
          }
        }
        root.innerHTML = \`
        \${webringBars}
        <div class="card-surface rounded-2xl overflow-hidden mb-8 shadow-xl">
          \${effectiveBannerUrl ? \`<div class="profile-banner h-44 sm:h-60 w-full overflow-hidden bg-slate-800"><a href="\${safeUrl(effectiveBannerUrl)}" target="_blank" rel="noopener noreferrer" data-lightbox data-lightbox-src="\${safeUrl(effectiveBannerUrl)}"\${profile.mobileBannerUrl ? \` data-lightbox-mobile-src="\${safeUrl(profile.mobileBannerUrl)}"\` : ''} data-lightbox-title="\${esc(profile.displayName)} — Banner Image" aria-label="View \${esc(profile.displayName)} banner image" class="block w-full h-full">\${profile.bannerUrl && profile.mobileBannerUrl ? \`<picture class="block w-full h-full"><source media="(max-width: 640px)" srcset="\${safeUrl(profile.mobileBannerUrl)}" /><img src="\${safeUrl(profile.bannerUrl)}" alt="\${esc(profile.displayName)} banner" class="w-full h-full object-cover" /></picture>\` : \`<img src="\${safeUrl(effectiveBannerUrl)}" alt="\${esc(profile.displayName)} banner" class="w-full h-full object-cover" />\`}</a></div>\` : ''}
          <div class="p-5 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-5 \${stackHasBannerAndAvatar ? '-mt-14 sm:-mt-16' : ''}">
            <div class="flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-5 min-w-0">
              \${profile.avatarUrl ? \`<a href="\${safeUrl(profile.avatarUrl)}" target="_blank" rel="noopener noreferrer" data-lightbox data-lightbox-title="\${esc(profile.displayName)} — Profile Photo" aria-label="View \${esc(profile.displayName)} profile photo" class="inline-block shrink-0 leading-none"><img src="\${safeUrl(profile.avatarUrl)}" alt="\${esc(profile.displayName)}" class="profile-avatar w-24 h-24 sm:w-28 sm:h-28 rounded-2xl object-cover border-4 border-slate-900 shadow-lg bg-slate-800 shrink-0" /></a>\` : ''}
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  \${webringLogoUrl ? \`<img class="wr-site-logo" src="\${esc(webringLogoUrl)}" alt="Webring" title="Webring Social Media Site" />\` : ''}
                  <h1 class="text-2xl sm:text-3xl font-extrabold">\${esc(profile.displayName)}</h1>
                  \${profile.isAgent ? \`<span class="wr-agent-badge" role="note" aria-label="Agent-managed profile: content is agent-generated" title="This profile is managed by an AI agent — content is agent-generated"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg><span>Agent</span></span>\` : ''}
                  \${stackHandle ? \`<span class="text-sm opacity-70">\${esc(stackHandle)}</span>\` : ''}
                  <span class="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono break-all" title="Verified Ed25519 DID Identity">\${esc(profile.did)}</span>
                </div>
                \${profile.tagline ? \`<p class="text-sm opacity-80 mt-1">\${esc(profile.tagline)}</p>\` : ''}
              </div>
            </div>
            <div class="flex flex-wrap gap-2 shrink-0">
              <a href="\${buildDeepLink('friend', profile.siteUrl, profile.displayName, profile.avatarUrl)}" class="accent-solid px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow">
                Follow+
              </a>
              <a href="./api/manifest.json" target="_blank" rel="noopener noreferrer" class="px-3 py-2 rounded-xl card-surface text-xs font-mono hover:opacity-80">
                JSON API
              </a>
            </div>
          </div>
          \${stackHasBody ? \`<div class="px-5 sm:px-8 pb-6">
            \${profile.bio ? \`<div class="prose-block profile-bio text-base leading-relaxed max-w-3xl mb-4">\${renderMarkdown(profile.bio)}</div>\` : ''}
            \${profile.now && profile.now.text ? \`<p class="text-sm rounded-lg px-3 py-1.5 mb-4 inline-block bg-indigo-500/10 border border-indigo-500/30"><strong>Now:</strong> \${esc(profile.now.text)}</p>\` : ''}
            \${(profile.interests || []).length ? \`<div class="flex flex-wrap gap-2 mb-4">\${(profile.interests || []).map(tag => \`<span class="text-xs px-3 py-1 rounded-full bg-white/10 font-medium">#\${esc(tag)}</span>\`).join('')}</div>\` : ''}
            \${stackHasMeta ? \`<div class="flex flex-wrap gap-4 text-xs opacity-80 pt-3 border-t border-white/10">
              \${profile.location ? \`<span>📍 \${esc(profile.location)}</span>\` : ''}
              \${profile.atprotoHandle ? \`<span>🦋 ATProto: @\${esc(profile.atprotoHandle)}</span>\` : ''}
              \${(profile.customLinks || []).map(l => \`<a href="\${safeUrl(l.url)}" target="_blank" rel="noopener noreferrer" class="underline hover:opacity-100">🔗 \${esc(l.label)}</a>\`).join('')}
            </div>\` : ''}
          </div>\` : ''}
        </div>

        \${headerAdHtml}

        \${stackContentHtml}

        \${footerAdHtml}
        \${footerHtml}
      \`;
      }

      // Interactive extras: lightbox, post view, sortable tables (pageEnhancements.ts)
      const installPageEnhancements = ${enhancementsSource};
      let enhancements = null;
      if (installPageEnhancements && !(profile.appearance && profile.appearance.interactions === 'off')) {
        try {
          enhancements = installPageEnhancements({ root, profile, albums: allAlbums, items: allItems, esc, safeUrl, buildDeepLink, renderItem, projectUrl: ${JSON.stringify(WEBRING_STUDIO_URL)} });
        } catch (err) {
          console.warn('Interactive extras unavailable:', err);
        }
      }

      // Live Hub thread hydration (optional, when commentConfig.provider === 'webring-hub')
      function flattenHubThreadChildren(parentNode, out) {
        if (!parentNode || !Array.isArray(parentNode.children)) return;
        const parentCanonical = String(parentNode.canonicalUrl || '');
        for (const child of parentNode.children) {
          if (!child || !child.canonicalUrl) continue;
          const isHidden = Boolean(child.hidden);
          const hasChildren = Array.isArray(child.children) && child.children.length > 0;
          if (isHidden && !hasChildren) continue;
          out.push({
            targetCanonicalUrl: String(child.targetUrl || parentCanonical),
            authorSiteUrl: String(child.siteUrl || ''),
            authorName: String(child.displayName || child.handle || child.did || 'Member'),
            commentary: isHidden ? '_[removed by moderator]_' : String(child.commentary || child.title || ''),
            sourceItemUrl: String(child.canonicalUrl),
            createdAt: String(child.createdAt || child.publishedAt || '')
          });
          flattenHubThreadChildren(child, out);
        }
      }

      function refreshThreadSlots(itemId, canonicalUrl) {
        const item = allItems.find(i => i && (i.id === itemId || i.canonicalUrl === canonicalUrl));
        if (!item) return;
        const slots = root.querySelectorAll('.wr-thread-slot');
        for (const slot of slots) {
          if (slot.getAttribute('data-thread-item') === item.id || slot.getAttribute('data-thread-canonical') === item.canonicalUrl) {
            const isTpl = slot.getAttribute('data-thread-template') === '1';
            slot.innerHTML = renderThreadSectionInner(item, isTpl);
          }
        }
      }

      async function loadHubThreadForItem(itemId, canonicalUrl, triggerBtn) {
        if (!hubThreadBaseUrl || !profile.did || !itemId) return;
        if (triggerBtn) triggerBtn.disabled = true;
        try {
          const url = hubThreadBaseUrl + '/api/ext/social/v1/thread?did=' + encodeURIComponent(profile.did) + '&id=' + encodeURIComponent(itemId);
          const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
          if (!res.ok) return;
          const data = await res.json();
          const flattened = [];
          if (data && data.root) flattenHubThreadChildren(data.root, flattened);
          liveHubCommentsByRoot.set(canonicalUrl, flattened);
          refreshThreadSlots(itemId, canonicalUrl);
        } catch {
          if (triggerBtn) triggerBtn.disabled = false;
        }
      }

      const isPreviewPage = ${preview ? 'true' : 'false'};
      if (!isPreviewPage && !window.__WEBRING_ALBUM_ID__ && hubThreadBaseUrl && profile.did) {
        (async function hydrateHubThreads() {
          try {
            const res = await fetch(hubThreadBaseUrl + '/api/ext/social/v1/thread-counts?did=' + encodeURIComponent(profile.did), {
              credentials: 'omit',
              referrerPolicy: 'no-referrer'
            });
            if (!res.ok) return;
            const data = await res.json();
            const counts = (data && data.counts && typeof data.counts === 'object') ? data.counts : {};
            const toHydrate = [];
            for (const item of allItems) {
              const n = Number(counts[item.id] || 0);
              if (n > 0) {
                hubThreadCounts.set(item.id, n);
                toHydrate.push(item);
              }
            }
            // Auto-hydrate up to the first 10 posts with Hub replies; show click-to-load for any additional posts
            const autoItems = toHydrate.slice(0, 10);
            for (const extra of toHydrate.slice(10)) refreshThreadSlots(extra.id, extra.canonicalUrl);
            await Promise.all(autoItems.map(item => loadHubThreadForItem(item.id, item.canonicalUrl, null)));
          } catch {}
        })();
      }

      // Loading an archive month appends its posts in the page's layout
      async function loadArchiveItems(url) {
        const embedded = window.__WEBRING_ARCHIVES__;
        let doc = embedded && Object.prototype.hasOwnProperty.call(embedded, url) ? embedded[url] : null;
        if (!doc && window.location.protocol.startsWith('http')) {
          const res = await fetch('./' + String(url).replace(/^\\/+/, ''), { credentials: 'omit', cache: 'no-cache' });
          if (res.ok) doc = await res.json();
        }
        if (!doc || !Array.isArray(doc.items)) throw new Error('Archive unavailable');
        return doc.items.filter(i => i && typeof i.id === 'string' && typeof i.canonicalUrl === 'string');
      }
      root.addEventListener('click', async function(ev) {
        const button = ev.target && ev.target.closest ? ev.target.closest('[data-archive-url]') : null;
        if (!button || button.disabled) return;
        const list = root.querySelector('[data-archive-list]');
        if (!list) return;
        button.disabled = true;
        try {
          const loaded = await loadArchiveItems(button.getAttribute('data-archive-url'));
          loaded.forEach(i => allItems.push(i));
          if (enhancements && enhancements.addItems) enhancements.addItems(loaded);
          const group = document.createElement('div');
          group.className = 'older-month-items mb-8';
          group.innerHTML = '<h3 class="text-lg font-bold mb-3">' + esc(button.getAttribute('data-archive-label')) + '</h3>' +
            '<div class="' + archiveView.wrapClass + '">' + loaded.map(archiveView.renderItem).join('') + '</div>';
          list.appendChild(group);
          button.classList.add('opacity-50');
        } catch (err) {
          button.disabled = false;
          button.setAttribute('title', 'Couldn\\'t load this month. Try again.');
        }
      });

      // Initialize any rendered AdSense slots
      if (profile.adsAddon && profile.adsAddon.enabled && typeof window !== 'undefined') {
        const adNodes = root.querySelectorAll('ins.adsbygoogle');
        adNodes.forEach(() => {
          try {
            (window.adsbygoogle = window.adsbygoogle || []).push({});
          } catch (e) {}
        });
      }

      // Optional GA4 Webring interaction click tracking
      if (profile.analyticsAddon && profile.analyticsAddon.enabled && profile.analyticsAddon.trackRingInteractions !== false && typeof window.gtag === 'function') {
        root.addEventListener('click', function(ev) {
          const anchor = ev.target && ev.target.closest ? ev.target.closest('a[href^="webring://"]') : null;
          if (anchor) {
            window.gtag('event', 'webring_interact', {
              href: anchor.getAttribute('href') || ''
            });
          }
        });
      }

      // Mobile-aware handoff for webring:// links (keeps Desktop Studio protocol unchanged)
      const isMobileBrowser =
        window.parent === window &&
        ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
          /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''));

      if (isMobileBrowser) {
        const HUB_STORAGE_KEY = 'webring-companion-hub-url';
        function showMobileHandoffModal(rawHref) {
          let params;
          try {
            const qIdx = rawHref.indexOf('?');
            params = new URLSearchParams(qIdx >= 0 ? rawHref.slice(qIdx + 1) : '');
          } catch (e) {
            params = new URLSearchParams();
          }
          const action = params.get('action') || 'friend';
          const targetUrl = params.get('targetUrl') || profile.siteUrl || window.location.href;
          const title = params.get('title') || profile.displayName || '';
          const actionLabels = {
            friend: 'Follow Site',
            like: 'Like Post',
            comment: 'Reply to Post',
            share: 'Share Post',
            'join-ring': 'Join Webring'
          };
          const headingText = actionLabels[action] || 'Webring Action';

          const existing = document.getElementById('webring-mobile-handoff');
          if (existing) existing.remove();

          const backdrop = document.createElement('div');
          backdrop.id = 'webring-mobile-handoff';
          backdrop.setAttribute('role', 'dialog');
          backdrop.setAttribute('aria-modal', 'true');
          backdrop.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,0.82);backdrop-filter:blur(4px);display:flex;align-items:flex-end;justify-content:center;padding:12px;';

          const card = document.createElement('div');
          card.style.cssText = 'width:100%;max-width:480px;background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:16px;padding:16px;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;gap:10px;';

          const head = document.createElement('div');
          head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;';
          const h3 = document.createElement('div');
          h3.style.cssText = 'font-weight:800;font-size:16px;';
          h3.textContent = headingText + ' (Mobile)';
          const closeBtn = document.createElement('button');
          closeBtn.type = 'button';
          closeBtn.textContent = '✕';
          closeBtn.setAttribute('aria-label', 'Close');
          closeBtn.style.cssText = 'background:#1e293b;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:4px 10px;cursor:pointer;font-weight:700;';
          closeBtn.addEventListener('click', function() { backdrop.remove(); });
          head.appendChild(h3);
          head.appendChild(closeBtn);
          card.appendChild(head);

          const desc = document.createElement('div');
          desc.style.cssText = 'font-size:12px;color:#94a3b8;line-height:1.45;word-break:break-all;';
          desc.textContent = (title ? title + ' — ' : '') + targetUrl;
          card.appendChild(desc);

          const label = document.createElement('label');
          label.style.cssText = 'font-size:12px;font-weight:600;color:#cbd5e1;';
          label.textContent = 'Your Webring Companion Hub URL:';
          const hubInput = document.createElement('input');
          hubInput.type = 'url';
          hubInput.placeholder = 'https://your-hub.example';
          hubInput.value = (function() { try { return localStorage.getItem(HUB_STORAGE_KEY) || ''; } catch (e) { return ''; } })();
          hubInput.style.cssText = 'width:100%;background:#020617;color:#f8fafc;border:1px solid #334155;border-radius:10px;padding:10px 12px;font-size:14px;';
          card.appendChild(label);
          card.appendChild(hubInput);

          const errEl = document.createElement('div');
          errEl.style.cssText = 'font-size:12px;color:#fda4af;display:none;';
          card.appendChild(errEl);

          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.textContent = 'Open in Mobile Companion ↗';
          openBtn.style.cssText = 'width:100%;background:#6366f1;color:#fff;border:0;border-radius:10px;padding:11px 14px;font-size:14px;font-weight:700;cursor:pointer;';
          openBtn.addEventListener('click', function() {
            const rawHub = (hubInput.value || '').trim();
            let parsedHub;
            try {
              const candidate = new RegExp('^https?://', 'i').test(rawHub) ? rawHub : 'https://' + rawHub;
              parsedHub = new URL(candidate);
              if (parsedHub.protocol !== 'https:' && parsedHub.protocol !== 'http:') parsedHub = null;
            } catch (e) {
              parsedHub = null;
            }
            if (!parsedHub) {
              errEl.textContent = 'Enter a valid https:// Hub URL where your Companion PWA is hosted.';
              errEl.style.display = 'block';
              return;
            }
            const cleanHub = parsedHub.origin + parsedHub.pathname.replace(new RegExp('/+$'), '');
            try { localStorage.setItem(HUB_STORAGE_KEY, cleanHub); } catch (e) {}
            const frag = new URLSearchParams();
            frag.set('action', action);
            frag.set('targetUrl', targetUrl);
            if (title) frag.set('title', title);
            window.location.href = cleanHub + '/app/#' + frag.toString();
          });
          card.appendChild(openBtn);

          const row = document.createElement('div');
          row.style.cssText = 'display:flex;gap:8px;';
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.textContent = 'Copy URL';
          copyBtn.style.cssText = 'flex:1;background:#1e293b;color:#f8fafc;border:1px solid #334155;border-radius:10px;padding:9px 10px;font-size:12px;font-weight:600;cursor:pointer;';
          copyBtn.addEventListener('click', function() {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(targetUrl).then(function() { copyBtn.textContent = 'Copied ✓'; }).catch(function() {});
            }
          });
          const desktopLink = document.createElement('a');
          desktopLink.href = rawHref;
          desktopLink.textContent = 'Try Desktop App';
          desktopLink.style.cssText = 'flex:1;text-align:center;text-decoration:none;background:#1e293b;color:#94a3b8;border:1px solid #334155;border-radius:10px;padding:9px 10px;font-size:12px;font-weight:600;';
          row.appendChild(copyBtn);
          row.appendChild(desktopLink);
          card.appendChild(row);

          backdrop.addEventListener('click', function(e) { if (e.target === backdrop) backdrop.remove(); });
          backdrop.appendChild(card);
          document.body.appendChild(backdrop);
        }

        root.addEventListener('click', function(ev) {
          const anchor = ev.target && ev.target.closest ? ev.target.closest('a[href^="webring://"]') : null;
          if (!anchor) return;
          ev.preventDefault();
          showMobileHandoffModal(anchor.getAttribute('href') || '');
        });
      }
    })();
  </script>${preview ? PREVIEW_BRIDGE : ''}
</body>
</html>`);
  }

  /** Look & feel as <body> attributes, so the published page is styled before its script runs. */
  private appearanceAttributes(appearance: Appearance): string {
    const attrs: string[] = [];
    const styleProps: string[] = [];
    const hexRe = /^#[0-9a-fA-F]{6}$/;
    const allowedFonts = new Set(['sans', 'serif', 'rounded', 'mono']);
    const allowedFontSizes = new Set(['compact', 'comfortable']);
    const allowedDensities = new Set(['compact', 'spacious']);
    const allowedCorners = new Set(['sharp', 'soft']);
    const allowedBorders = new Set(['none', 'thin', 'medium', 'thick']);
    const allowedShadows = new Set(['none', 'subtle', 'elevated']);
    const allowedBanners = new Set(['short', 'tall']);
    const allowedBackgrounds = new Set(['gradient', 'banner-blur']);
    const allowedStructures = new Set(['two-equal', 'sidebar-right', 'sidebar-left']);
    if (appearance.font && allowedFonts.has(appearance.font)) attrs.push(`data-font="${appearance.font}"`);
    if (appearance.headingFont && allowedFonts.has(appearance.headingFont)) {
      attrs.push(`data-heading-font="${appearance.headingFont}"`);
    }
    if (appearance.fontSize && allowedFontSizes.has(appearance.fontSize)) {
      attrs.push(`data-font-size="${appearance.fontSize}"`);
    }
    if (appearance.density && allowedDensities.has(appearance.density)) {
      attrs.push(`data-density="${appearance.density}"`);
    }
    if (appearance.corners && allowedCorners.has(appearance.corners)) attrs.push(`data-corners="${appearance.corners}"`);
    if (appearance.borderWidth && allowedBorders.has(appearance.borderWidth)) {
      attrs.push(`data-border-width="${appearance.borderWidth}"`);
    }
    if (appearance.shadow && allowedShadows.has(appearance.shadow)) {
      attrs.push(`data-shadow="${appearance.shadow}"`);
    }
    if (appearance.surface === 'flat') attrs.push('data-surface="flat"');
    if (appearance.bannerHeight && allowedBanners.has(appearance.bannerHeight)) attrs.push(`data-banner="${appearance.bannerHeight}"`);
    if (appearance.avatarShape === 'circle') attrs.push('data-avatar="circle"');
    if (appearance.background && allowedBackgrounds.has(appearance.background)) attrs.push(`data-background="${appearance.background}"`);
    if (appearance.pageStructure && allowedStructures.has(appearance.pageStructure)) {
      attrs.push(`data-structure="${appearance.pageStructure}"`);
    }
    if (appearance.accent && hexRe.test(appearance.accent)) {
      const n = parseInt(appearance.accent.slice(1), 16);
      const luminance = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
      attrs.push('data-accent');
      styleProps.push(`--accent: ${appearance.accent}`, `--accent-ink: ${luminance > 0.6 ? '#0b1020' : '#ffffff'}`);
    }
    const paletteMap: Array<[string, string | undefined]> = [
      ['--wr-page-bg', appearance.pageBg],
      ['--wr-page-bg-2', appearance.pageBgSecondary],
      ['--wr-surface-bg', appearance.surfaceBg],
      ['--wr-header-bg', appearance.headerBg],
      ['--wr-text', appearance.textColor],
      ['--wr-muted', appearance.mutedTextColor],
      ['--wr-border', appearance.borderColor],
      ['--wr-link', appearance.linkColor],
    ];
    let hasPalette = false;
    for (const [prop, val] of paletteMap) {
      if (val && hexRe.test(val)) {
        styleProps.push(`${prop}: ${val}`);
        hasPalette = true;
      }
    }
    if (hasPalette) attrs.push('data-custom-palette');
    if (styleProps.length) attrs.push(`style="${styleProps.join('; ')}"`);
    return attrs.length ? ` ${attrs.join(' ')}` : '';
  }

  private escapeHtml(str: string): string {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}


export const SITE_CSS_MISSING_MESSAGE = 'Site stylesheet missing — run npm run build:site-css';

/** The compiled site stylesheet: the first candidate that exists. A page without it would publish unstyled. */
export function loadSiteCss(candidates: string[]): string {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return fs.readFileSync(candidate, 'utf8');
  }
  throw new Error(SITE_CSS_MISSING_MESSAGE);
}

/** Small Webring logo thumbnail as a data URI so standalone/exported pages work without extra image requests. */
export function loadWebringLogoDataUri(candidates: string[]): string {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return `data:image/png;base64,${fs.readFileSync(candidate).toString('base64')}`;
    }
  }
  return '';
}

/** Stands in for the inline scripts' hashes in a page's CSP until the page is complete. */
const INLINE_SCRIPT_HASHES = '__WEBRING_INLINE_SCRIPT_HASHES__';

/** CSP sources for each inline <script> in the page (those without src), as the browser hashes them. */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>();
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(match[1])) continue;
    hashes.add(`'sha256-${crypto.createHash('sha256').update(match[2], 'utf8').digest('base64')}'`);
  }
  return [...hashes];
}

/**
 * Fills the page's CSP with the hash of every inline script, so the page runs its own scripts
 * and nothing injected (no 'unsafe-inline'). Line endings are normalised first, as an HTML
 * parser does before a browser hashes a script.
 */
function withInlineScriptHashes(page: string): string {
  const html = page.replace(/\r\n?/g, '\n');
  if (html.split(INLINE_SCRIPT_HASHES).length !== 2) throw new Error('Page CSP is missing its script-hash placeholder.');
  return html.replace(INLINE_SCRIPT_HASHES, inlineScriptHashes(html).join(' '));
}

/**
 * The full path for a file the generator writes, refusing anything that would land outside the
 * export folder (an absolute path, `..`, or a crafted address).
 */
export function safeOutputPath(outputDir: string, relPath: string): string {
  const root = path.resolve(outputDir);
  const full = path.resolve(root, relPath);
  if (!relPath || path.isAbsolute(relPath) || !full.startsWith(root + path.sep)) {
    throw new Error(`Refusing to write outside the export folder: ${relPath}`);
  }
  return full;
}

/** JSON that's safe inside a <script> element. */
function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/** Where "What's Circle Studio?" on a published page points. */
const WEBRING_STUDIO_URL = 'https://github.com/lnsCorey/webring-studio';

/** Marks a folder Studio exports to. Only this makes a non-empty folder Studio's to write into. */
export const EXPORT_MARKER = '.webring-studio-export';

export class ExportFolderRefusedError extends Error {
  constructor() {
    super("This folder isn't empty and wasn't created by Studio. Choose an empty folder or one Studio exported to before.");
    this.name = 'ExportFolderRefusedError';
  }
}

/**
 * Whether Studio may write into `dir`: it doesn't exist, it's empty, or it has Studio's export
 * marker. The saved export folder from an older build (marked .webring-studio, or holding an
 * api/manifest.json) is accepted once and gets the new marker. Nothing else is: any site has an
 * api/manifest.json, so that alone proves nothing.
 */
export function checkExportFolder(dir: string, savedExportPath?: string): { ok: boolean; migrate?: boolean } {
  if (!fs.existsSync(dir)) return { ok: true };
  if (!fs.statSync(dir).isDirectory()) return { ok: false };
  if (fs.readdirSync(dir).length === 0) return { ok: true };
  if (fs.existsSync(path.join(dir, EXPORT_MARKER))) return { ok: true };
  const isSaved = Boolean(savedExportPath) && path.resolve(savedExportPath!) === path.resolve(dir);
  const legacy = fs.existsSync(path.join(dir, '.webring-studio')) || fs.existsSync(path.join(dir, 'api', 'manifest.json'));
  return isSaved && legacy ? { ok: true, migrate: true } : { ok: false };
}

/**
 * Claims an export folder before writing: refuses one that isn't Studio's, then writes a lock
 * file with a random token and reads it back with the marker, so a folder swapped in between the
 * check and the write is caught. Returns the lock path to remove afterwards (null when none).
 */
function claimExportFolder(dir: string, savedExportPath?: string): string | null {
  const check = checkExportFolder(dir, savedExportPath);
  if (!check.ok) throw new ExportFolderRefusedError();
  if (!fs.existsSync(dir) || fs.readdirSync(dir).length === 0) return null;
  const marker = path.join(dir, EXPORT_MARKER);
  if (check.migrate) fs.writeFileSync(marker, 'webring-studio export\n', 'utf8');
  const lockPath = path.join(dir, `${EXPORT_MARKER}.lock`);
  const token = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(lockPath, token, 'utf8');
  if (fs.readFileSync(lockPath, 'utf8') !== token || !fs.existsSync(marker)) {
    fs.rmSync(lockPath, { force: true });
    throw new ExportFolderRefusedError();
  }
  return lockPath;
}

/**
 * Studio preview only (sandboxed iframe): links never navigate the preview. webring:// actions
 * open the matching form in Studio, album links open the album in Studio's Albums tab, web
 * links (including a random ring member for Random) open in the browser, and Media Library images
 * open in the image viewer, via postMessage.
 */
const PREVIEW_BRIDGE = `
  <script>
    document.addEventListener('click', function(ev) {
      var anchor = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!anchor) return;
      var href = anchor.getAttribute('href') || '';
      if (href.charAt(0) === '#') return;
      if (anchor.closest('[data-lightbox], [data-open-post]')) return; // opens in the page's own viewer
      ev.preventDefault();
      ev.stopPropagation();
      // Random picks from the ring members saved at publish; the preview never reads the hub
      var rotation = (anchor.getAttribute('data-ring-random') || '').split(' ').filter(Boolean);
      if (rotation.length) {
        parent.postMessage({ type: 'webring-preview-open', href: rotation[Math.floor(Math.random() * rotation.length)] }, '*');
        return;
      }
      // Album pages aren't in the preview: Studio opens the album in its Albums tab instead
      var albumPage = /^(?:\\.\\/)?albums\\/([^\\/?#]+)\\/?(?:index\\.html)?$/i.exec(href);
      if (anchor.hasAttribute('data-album-link') || albumPage) {
        parent.postMessage({ type: 'webring-preview-album', href: href, albumId: anchor.getAttribute('data-album-link') || '', slug: albumPage ? albumPage[1] : '' }, '*');
      } else if (/^webring:/i.test(href)) parent.postMessage({ type: 'webring-preview-deeplink', href: href }, '*');
      else if (/^https?:/i.test(anchor.href)) parent.postMessage({ type: 'webring-preview-open', href: anchor.href }, '*');
      // Media Library files ("Open full size") open in the computer's image viewer
      else if (/^studio-media:/i.test(anchor.href)) parent.postMessage({ type: 'webring-preview-media', href: anchor.href }, '*');
    }, true);
  </script>`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only absolute http(s) URLs make it into links; anything else is dropped. */
function safeExternalUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** How a ring page borrows the maintainer's site design. */
export interface RingPageStyle {
  light: boolean;
  accent?: string;
  font?: string;
  /** Studio's preview: local Media Library images, and links that go nowhere. */
  preview?: boolean;
}

const RING_PAGE_FONTS: Record<string, string> = {
  serif: 'Georgia, "Times New Roman", serif',
  rounded: '"Nunito", "Segoe UI Rounded", system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, monospace',
};

/** The ring page style for a profile: its theme's light or dark look and its Site Design accent. */
export function ringPageStyleFor(profile: { theme?: string; appearance?: { accent?: string; font?: string } }): RingPageStyle {
  const theme = profile.theme && Object.prototype.hasOwnProperty.call(TEMPLATE_CONFIG, profile.theme) ? profile.theme : 'neo-webring';
  return {
    light: TEMPLATE_CONFIG[theme as keyof typeof TEMPLATE_CONFIG].light,
    accent: profile.appearance?.accent,
    font: profile.appearance?.font,
  };
}

/**
 * A hosted ring's public page: banner, description, rules, member cards and how to join. It has
 * no script (strict CSP), takes its colours from the maintainer's site design, and still works
 * as a plain member list when styles don't load.
 */
export function buildRingDirectoryHtml(doc: WebringHubDocument, style: RingPageStyle = { light: false }): string {
  const closed = doc.status === 'closed';
  const hexColour = (value: string | undefined) => (value && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '');
  const accent = hexColour(doc.accent) || hexColour(style.accent) || '#6366f1';
  const font = RING_PAGE_FONTS[style.font || ''] || 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const httpsImage = (value: string | undefined) => {
    if (style.preview && value?.startsWith('studio-media://local/')) return value;
    const url = value ? safeExternalUrl(value) : null;
    return url && url.startsWith('https://') ? url : null;
  };
  const banner = httpsImage(doc.bannerUrl);
  const members = doc.members
    .map((m) => {
      const href = safeExternalUrl(m.siteUrl);
      if (!href) return '';
      const name = escapeHtml(m.displayName.slice(0, 120));
      const avatar = httpsImage(m.avatarUrl);
      const initial = escapeHtml((m.displayName.trim().charAt(0) || '?').toUpperCase());
      return `<li class="member">
        <a href="${escapeHtml(href)}" rel="noopener">
          ${avatar ? `<img src="${escapeHtml(avatar)}" alt="" loading="lazy" />` : `<span class="initial" aria-hidden="true">${initial}</span>`}
          <span class="who"><strong>${name}</strong> <span class="host">${escapeHtml(new URL(href).host)}</span>${
            m.tagline ? `<span class="tagline">${escapeHtml(m.tagline.slice(0, 200))}</span>` : ''
          }</span>
        </a>
      </li>`;
    })
    .join('\n      ');
  const joinLink = `webring://interact?action=join-ring&targetUrl=${encodeURIComponent(doc.hubUrl)}&title=${encodeURIComponent(doc.name)}`;
  const maintainer = safeExternalUrl(doc.maintainerUrl);
  const pageUrl = doc.directoryUrl ? safeExternalUrl(doc.directoryUrl) : null;
  const palette = style.light
    ? '--bg: #f8fafc; --fg: #1e293b; --muted: #64748b; --card: #ffffff; --line: #e2e8f0;'
    : '--bg: #0f172a; --fg: #e2e8f0; --muted: #94a3b8; --card: #1e293b; --line: #334155;';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https: data:${style.preview ? ' studio-media:' : ''};" />${
    style.preview ? '\n  <base target="_blank" />' : ''
  }
  <title>${escapeHtml(doc.name)} · Webring</title>
  <meta name="description" content="${escapeHtml(doc.tagline || doc.description)}" />
  <meta property="og:title" content="${escapeHtml(doc.name)}" />
  <meta property="og:description" content="${escapeHtml(doc.tagline || doc.description)}" />${
    banner ? `\n  <meta property="og:image" content="${escapeHtml(banner)}" />` : ''
  }${pageUrl ? `\n  <link rel="canonical" href="${escapeHtml(pageUrl)}" />` : ''}
  <link rel="alternate" type="application/json" href="${escapeHtml(doc.hubUrl)}" title="Ring file (signed member list)" />
  <style>
    :root { ${palette} --accent: ${accent}; color-scheme: ${style.light ? 'light' : 'dark'}; }
    * { box-sizing: border-box; }
    body { font-family: ${font}; margin: 0; line-height: 1.55; color: var(--fg); background: var(--bg); }
    main { max-width: 46rem; margin: 0 auto; padding: 0 1rem 3rem; }
    a { color: var(--accent); }
    .banner { width: 100%; max-height: 16rem; object-fit: cover; display: block; border-radius: 0 0 1rem 1rem; }
    header { padding: 2rem 0 1rem; }
    .kicker { display: inline-block; font-size: 0.7rem; font-weight: 700; letter-spacing: 0.08em; padding: 0.15rem 0.6rem; border-radius: 999px; background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--accent); }
    h1 { margin: 0.5rem 0 0.25rem; font-size: 2rem; line-height: 1.2; }
    .lead { font-size: 1.1rem; margin: 0.25rem 0; }
    .muted, .host { color: var(--muted); font-size: 0.9em; }
    section { margin-top: 2rem; }
    h2 { font-size: 1.15rem; border-bottom: 1px solid var(--line); padding-bottom: 0.35rem; }
    .rules { background: var(--card); border: 1px solid var(--line); border-radius: 0.75rem; padding: 0.25rem 1rem; }
    .members { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: 0.75rem; }
    .member a { display: flex; gap: 0.75rem; align-items: center; padding: 0.75rem; border-radius: 0.75rem; background: var(--card); border: 1px solid var(--line); color: inherit; text-decoration: none; height: 100%; }
    .member a:hover { border-color: var(--accent); }
    .member img, .member .initial { width: 2.75rem; height: 2.75rem; border-radius: 999px; object-fit: cover; flex-shrink: 0; }
    .member .initial { display: flex; align-items: center; justify-content: center; font-weight: 800; background: var(--accent); color: #fff; }
    .who { display: flex; flex-direction: column; min-width: 0; }
    .who .host, .who .tagline { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tagline { font-size: 0.85em; }
    .join { background: var(--card); border: 1px solid var(--line); border-radius: 0.75rem; padding: 1rem; }
    .button { display: inline-block; padding: 0.5rem 1rem; border-radius: 0.5rem; background: var(--accent); color: #fff; font-weight: 600; text-decoration: none; }
    code { word-break: break-all; font-size: 0.85em; }
    footer { margin-top: 3rem; font-size: 0.85em; color: var(--muted); }
  </style>
</head>
<body>
  ${banner ? `<img class="banner" src="${escapeHtml(banner)}" alt="" />` : ''}
  <main>
    <header>
      <span class="kicker">WEBRING</span>
      <h1>${escapeHtml(doc.name)}</h1>
      ${doc.tagline ? `<p class="lead">${escapeHtml(doc.tagline)}</p>` : ''}
      ${doc.description ? `<p>${escapeHtml(doc.description)}</p>` : ''}
      ${maintainer ? `<p class="muted">Maintained by <a href="${escapeHtml(maintainer)}" rel="noopener">${escapeHtml(new URL(maintainer).host)}</a></p>` : ''}
    </header>
  ${
    closed
      ? '<p><strong>This ring has closed.</strong></p>'
      : `${doc.rules?.trim() ? `<section>
    <h2>Ring rules</h2>
    <div class="rules">${renderMarkdown(doc.rules)}</div>
  </section>
  ` : ''}<section>
    <h2>Members (${doc.members.length})</h2>
    <ul class="members">
      ${members}
    </ul>
  </section>
  <section>
    <h2>Join this ring</h2>
    <div class="join">
      <p>Membership is curated${maintainer ? ` by <a href="${escapeHtml(maintainer)}" rel="noopener">the maintainer</a>` : ''}. With Circle Studio:</p>
      <ol>
        <li><a class="button" href="${escapeHtml(joinLink)}">Open this ring in Circle Studio</a>, or paste this page's address into Friends &amp; Webrings → Join a ring.</li>
        <li>Send the maintainer the request link Studio gives you.</li>
        <li>Once they approve and publish, Sync All adds the ring bar to your site.</li>
      </ol>
      <p class="muted">Ring file (signed member list): <code>${escapeHtml(doc.hubUrl)}</code></p>
    </div>
  </section>`
  }
    <footer>A static webring page made with Circle Studio. No tracking, no scripts.</footer>
  </main>
</body>
</html>
`;
}

/** Published beside a ring page so Studio can join from the page's address. */
export function ringPagePointer(doc: WebringHubDocument): { type: 'webring-ring-page'; name: string; hubUrl: string } {
  return { type: 'webring-ring-page', name: doc.name, hubUrl: doc.hubUrl };
}

/**
 * Script-free, strict-CSP standalone HTML page for a Toolsmith static Markdown subpage
 * (`/pages/<slug>/index.html`). All Markdown passes through `renderMarkdown()`, which escapes
 * raw HTML and restricts links to safe schemes.
 */
export function buildToolPageHtml(
  page: ToolPageRecord,
  owner: { displayName: string; siteUrl?: string },
  style: RingPageStyle = { light: false }
): string {
  const hexColour = (value: string | undefined) => (value && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '');
  const accent = hexColour(style.accent) || '#6366f1';
  const font = RING_PAGE_FONTS[style.font || ''] || 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const palette = style.light
    ? '--bg: #f8fafc; --fg: #1e293b; --muted: #64748b; --card: #ffffff; --line: #e2e8f0;'
    : '--bg: #0f172a; --fg: #e2e8f0; --muted: #94a3b8; --card: #1e293b; --line: #334155;';
  const siteUrl = owner.siteUrl ? safeExternalUrl(owner.siteUrl) : null;
  const canonicalUrl = siteUrl ? `${siteUrl.replace(/\/+$/, '')}/pages/${encodeURIComponent(page.slug)}/` : null;
  const plainDesc = markdownToPlainText(page.markdown).slice(0, 180);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none';" />
  <title>${escapeHtml(page.title)} · ${escapeHtml(owner.displayName)}</title>
  ${plainDesc ? `<meta name="description" content="${escapeHtml(plainDesc)}" />` : ''}
  ${canonicalUrl ? `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />` : ''}
  <style>
    :root { ${palette} --accent: ${accent}; color-scheme: ${style.light ? 'light' : 'dark'}; }
    * { box-sizing: border-box; }
    body { font-family: ${font}; margin: 0; line-height: 1.65; color: var(--fg); background: var(--bg); }
    main { max-width: 48rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    a { color: var(--accent); }
    .back { display: inline-block; font-size: 0.9rem; text-decoration: none; margin-bottom: 1.25rem; }
    .back:hover { text-decoration: underline; }
    header { margin-bottom: 1.75rem; border-bottom: 1px solid var(--line); padding-bottom: 1rem; }
    h1 { margin: 0 0 0.25rem; font-size: 2rem; line-height: 1.2; }
    .muted { color: var(--muted); font-size: 0.875rem; }
    article { background: var(--card); border: 1px solid var(--line); border-radius: 0.85rem; padding: 1.5rem 1.75rem; }
    article h2, article h3, article h4 { margin-top: 1.5rem; margin-bottom: 0.5rem; line-height: 1.3; }
    article h2:first-child, article p:first-child { margin-top: 0; }
    article pre { overflow-x: auto; padding: 0.85rem 1rem; border-radius: 0.5rem; background: rgba(15, 23, 42, 0.35); border: 1px solid var(--line); }
    article code { font-size: 0.88em; }
    article blockquote { margin: 1rem 0; padding: 0.5rem 1rem; border-left: 3px solid var(--accent); color: var(--muted); }
    article table { width: 100%; border-collapse: collapse; margin: 1rem 0; font-size: 0.92rem; }
    article th, article td { text-align: left; padding: 0.5rem 0.65rem; border-bottom: 1px solid var(--line); }
    article hr { border: 0; border-top: 1px solid var(--line); margin: 1.5rem 0; }
    footer { margin-top: 2.5rem; font-size: 0.85rem; color: var(--muted); }
  </style>
</head>
<body>
  <main>
    <a class="back" href="../../">&larr; Back to ${escapeHtml(owner.displayName)}</a>
    <header>
      <h1>${escapeHtml(page.title)}</h1>
      <div class="muted">Generated static page · Updated ${escapeHtml(page.updatedAt.slice(0, 10))}</div>
    </header>
    <article>
      ${renderMarkdown(page.markdown)}
    </article>
    <footer>A static page generated by Circle Studio. No tracking, no scripts.</footer>
  </main>
</body>
</html>
`;
}
