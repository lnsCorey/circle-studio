import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import { StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import { filterSafeManagedPaths } from '../electron/services/publisher';
import { readJpegDimensions } from '../electron/services/imagePipeline';
import { buildTextOgCardHtml, renderTextOgCardJpeg } from '../electron/services/ogCardRenderer';
import {
  buildPostAbsolutePageUrl,
  buildPostSlug,
  postPagePath,
  postPageUrl,
} from '../src/shared/schema';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'webring-posts-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeTestPng(width = 640, height = 480): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 79;
    png.data[i + 1] = 70;
    png.data[i + 2] = 229;
    png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Shareable per-post pages (posts/<id>-<title-slug>/)', () => {
  it('builds clean URL-safe slugs and paths', () => {
    expect(buildPostSlug('item-3fa91c0e', 'My Trip to Lisbon! (2026)')).toBe(
      'item-3fa91c0e-my-trip-to-lisbon-2026'
    );
    expect(buildPostSlug('item-3fa91c0e', '')).toBe('item-3fa91c0e');
    expect(postPagePath('item-3fa91c0e-hello')).toBe('posts/item-3fa91c0e-hello/index.html');
    expect(postPageUrl('item-3fa91c0e-hello')).toBe('posts/item-3fa91c0e-hello/');
    expect(buildPostAbsolutePageUrl('https://alice.example/', 'item-3fa91c0e-hello')).toBe(
      'https://alice.example/posts/item-3fa91c0e-hello/'
    );
  });

  it('generates standalone post pages with OG/Twitter meta, 1200x630 OG image, sitemap, robots, and Atom feed', () => {
    const workDir = makeTempDir();
    const dbPath = path.join(workDir, 'studio.sqlite');
    const mediaDir = path.join(workDir, 'media');
    const outDir = path.join(workDir, 'export');
    fs.mkdirSync(path.join(mediaDir, 'posts'), { recursive: true });
    fs.writeFileSync(path.join(mediaDir, 'posts', 'hero.png'), makeTestPng(800, 600));

    const db = new StudioDatabase(dbPath);
    try {
      db.updateProfile({
        displayName: 'Alice Rivera',
        handle: 'alice',
        siteUrl: 'https://alice.example',
        tagline: 'Indie web & synth sketches',
        publishSettings: {
          ...db.getProfile().publishSettings,
          publishLlmsTxt: true,
        },
      });

      const post = db.createItem({
        type: 'post',
        title: 'Building a Small Webring',
        commentary: 'Here is **why** decentralized personal sites are fun again.',
        mediaUrl: 'media/posts/hero.png',
        tags: ['webring', 'indieweb'],
      });
      // Non-post items must NOT get standalone pages
      const like = db.createItem({
        type: 'like',
        title: 'Cool friend photo',
        targetUrl: 'https://bob.example/api/albums.json#photo-1',
      });
      const share = db.createItem({
        type: 'share',
        title: 'Great article',
        targetUrl: 'https://example.org/post',
      });

      expect(post.slug).toBe(buildPostSlug(post.id, 'Building a Small Webring'));
      expect(post.pageUrl).toBe(`posts/${post.slug}/`);
      expect(like.slug).toBeUndefined();
      expect(share.slug).toBeUndefined();

      // Editing a post title must preserve its immutable slug so shared URLs never 404
      db.updateItem(post.id, { title: 'Building a Small Webring (Updated)' });
      const reloaded = db.getItems().find((i) => i.id === post.id)!;
      expect(reloaded.slug).toBe(post.slug);

      const gen = new StaticSiteGenerator(db, mediaDir);
      const res = gen.generateToDirectory(outDir);

      // Post page exists; like/share pages do not
      const postRel = postPagePath(post.slug!);
      expect(res.filesWritten).toContain(postRel);
      expect(res.filesWritten.filter((f) => f.startsWith('posts/'))).toEqual([postRel]);

      const postHtml = fs.readFileSync(path.join(outDir, postRel), 'utf8');
      expect(postHtml).toContain('<base href="../../">');
      expect(postHtml).toContain(`<link rel="canonical" href="https://alice.example/posts/${post.slug}/" />`);
      expect(postHtml).toContain('<meta property="og:type" content="article" />');
      expect(postHtml).toContain('<meta property="og:title" content="Building a Small Webring (Updated) · Alice Rivera" />');
      expect(postHtml).toContain('<meta property="og:description" content="Here is why decentralized personal sites are fun again." />');
      expect(postHtml).toContain('<meta property="og:image:width" content="1200" />');
      expect(postHtml).toContain('<meta property="og:image:height" content="630" />');
      expect(postHtml).toContain('<meta name="twitter:card" content="summary_large_image" />');
      expect(postHtml).toContain('application/ld+json');
      expect(postHtml).toContain('https://studio.lines2code.com');
      expect(postHtml).toContain('Get Circle Studio');

      // Verify derived 1200x630 JPEG OG image on disk
      const ogFiles = res.filesWritten.filter((f) => f.startsWith('media/og/'));
      expect(ogFiles.length).toBe(1);
      const ogBuf = fs.readFileSync(path.join(outDir, ogFiles[0]));
      expect(readJpegDimensions(ogBuf)).toEqual({ width: 1200, height: 630 });

      // Profile index.html now carries Open Graph + Atom feed discovery
      const indexHtml = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
      expect(indexHtml).toContain('<meta property="og:type" content="profile" />');
      expect(indexHtml).toContain('<link rel="canonical" href="https://alice.example/" />');
      expect(indexHtml).toContain('application/atom+xml');

      // Discovery files: sitemap.xml, robots.txt, feed.xml, llms.txt
      const sitemap = fs.readFileSync(path.join(outDir, 'sitemap.xml'), 'utf8');
      expect(sitemap).toContain(`https://alice.example/posts/${post.slug}/`);
      const robots = fs.readFileSync(path.join(outDir, 'robots.txt'), 'utf8');
      expect(robots).toContain('Sitemap: https://alice.example/sitemap.xml');
      const feed = fs.readFileSync(path.join(outDir, 'feed.xml'), 'utf8');
      expect(feed).toContain(`https://alice.example/posts/${post.slug}/`);
      const llms = fs.readFileSync(path.join(outDir, 'llms.txt'), 'utf8');
      expect(llms).toContain(`https://alice.example/posts/${post.slug}/`);

      // Publish ledger safety filter allows posts/, media/og/, sitemap.xml, robots.txt, feed.xml
      const safe = filterSafeManagedPaths([postRel, ogFiles[0], 'sitemap.xml', 'robots.txt', 'feed.xml', '../escape.html']);
      expect(safe).toEqual([postRel, ogFiles[0], 'sitemap.xml', 'robots.txt', 'feed.xml']);
    } finally {
      db.close();
    }
  });

  it('escapes HTML in text OG card template and returns null gracefully when headless', async () => {
    const html = buildTextOgCardHtml({
      title: 'Hello <script>alert(1)</script>',
      excerpt: 'Safe & sound',
      authorName: 'Alice',
      siteHost: 'alice.example',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(await renderTextOgCardJpeg({ title: 'Test', excerpt: '', authorName: 'Alice', siteHost: 'alice.example' })).toBeNull();
  });
});
