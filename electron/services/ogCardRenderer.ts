import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OG_CARD_HEIGHT, OG_CARD_WIDTH } from './imagePipeline';

export interface TextOgCardInput {
  title: string;
  excerpt: string;
  authorName: string;
  siteHost: string;
  accentColor?: string;
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildTextOgCardHtml(input: TextOgCardInput): string {
  const accent = /^#[0-9a-f]{6}$/i.test(input.accentColor || '') ? input.accentColor! : '#6366f1';
  const title = escapeHtml(input.title.slice(0, 120));
  const excerpt = escapeHtml(input.excerpt.slice(0, 220));
  const author = escapeHtml(input.authorName.slice(0, 80));
  const host = escapeHtml(input.siteHost.slice(0, 100));

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: ${OG_CARD_WIDTH}px;
    height: ${OG_CARD_HEIGHT}px;
    background: radial-gradient(circle at top right, ${accent}33 0%, #0f172a 55%, #020617 100%);
    color: #f8fafc;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 64px 72px;
    overflow: hidden;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-size: 22px;
    font-weight: 700;
    color: #c7d2fe;
    letter-spacing: 0.02em;
  }
  .dot {
    width: 14px;
    height: 14px;
    border-radius: 999px;
    background: ${accent};
  }
  .title {
    font-size: 56px;
    font-weight: 800;
    line-height: 1.12;
    letter-spacing: -0.02em;
    color: #ffffff;
    margin-top: 24px;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .excerpt {
    font-size: 26px;
    line-height: 1.45;
    color: #cbd5e1;
    margin-top: 22px;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-top: 24px;
    border-top: 2px solid #1e293b;
    font-size: 22px;
    color: #94a3b8;
  }
  .host { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #e2e8f0; }
</style>
</head>
<body>
  <div>
    <div class="badge"><span class="dot"></span>${author}</div>
    <h1 class="title">${title}</h1>
    ${excerpt ? `<p class="excerpt">${excerpt}</p>` : ''}
  </div>
  <div class="footer">
    <span class="host">${host || 'Circle Studio'}</span>
    <span>Shared from ${author}'s Webring</span>
  </div>
</body>
</html>`;
}

/** Deterministic cache key for a text OG card so unchanged posts reuse their rendered image. */
export function textOgCardHash(input: TextOgCardInput): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([input.title, input.excerpt, input.authorName, input.siteHost, input.accentColor || '']))
    .digest('hex')
    .slice(0, 12);
}

/**
 * Renders a 1200×630 JPEG Open Graph card for a text-only post using Electron's offscreen
 * BrowserWindow when available (GUI mode). Returns `null` cleanly when running headless
 * (Node, MCP CLI, or vitest), allowing callers to fall back to the profile banner/avatar.
 */
export async function renderTextOgCardJpeg(input: TextOgCardInput): Promise<Buffer | null> {
  if (!process.versions?.electron) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron');
    if (!electron?.BrowserWindow || !electron?.app?.isReady?.()) return null;

    const win = new electron.BrowserWindow({
      width: OG_CARD_WIDTH,
      height: OG_CARD_HEIGHT,
      show: false,
      frame: false,
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    });
    try {
      const html = buildTextOgCardHtml(input);
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const img = await win.webContents.capturePage({
        x: 0,
        y: 0,
        width: OG_CARD_WIDTH,
        height: OG_CARD_HEIGHT,
      });
      return img.toJPEG(86);
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  } catch {
    return null;
  }
}

/**
 * Optional pre-render helper called from the GUI before `generateToDirectory` so text-only
 * posts have cached 1200×630 JPEGs on disk inside `mediaStoreDir/og-cache/`.
 * Synchronous `generateToDirectory` then simply copies any cached card or falls back cleanly.
 */
export async function ensureCachedTextOgCard(
  cacheDir: string,
  input: TextOgCardInput
): Promise<string | null> {
  const hash = textOgCardHash(input);
  const outPath = path.join(cacheDir, `${hash}.jpg`);
  if (fs.existsSync(outPath)) return outPath;
  const jpeg = await renderTextOgCardJpeg(input);
  if (!jpeg) return null;
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(outPath, jpeg);
  return outPath;
}
