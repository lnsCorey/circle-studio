import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { detectImageFormat, processImage, WEB_MAX_SIDE } from './imagePipeline';
import { isSafeLocalMediaUrl } from '../../src/shared/schema';

/** What a kept (not re-encoded) saved image must start with, by its declared type. */
const KEPT_IMAGE_SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  gif: (b) => b.length >= 6 && /^GIF8[79]a$/.test(b.toString('ascii', 0, 6)),
  webp: (b) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  avif: (b) => b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp' && /^avi[fs]$/.test(b.toString('ascii', 8, 12)),
};

/**
 * The persona's local photo library (its media store folder):
 *
 *   albums/<albumId>/<hash>.<ext>        web copy, published as media/albums/<albumId>/<hash>.<ext>
 *   albums/<albumId>/<hash>.thumb.<ext>  thumbnail, published the same way
 *   originals/<hash>.<ext>               the imported original, kept locally and never published
 *   profile/<avatar|banner>-<hash>.<ext> the uploaded profile photo and banner, one of each
 *   saved/<hash>.<ext>                   images of friends' posts the user saved; never published
 *
 * Web files are named by a hash of their content, so a changed photo gets a new URL (no stale
 * caches on hosts or in friends' feeds) and the album manifest can list exact hashes.
 */

export interface ImportedMedia {
  url: string;
  thumbUrl: string;
  sha256: string;
  bytes: number;
  mimeType: string;
  width: number;
  height: number;
  thumbSha256: string;
  thumbBytes: number;
  thumbWidth: number;
  thumbHeight: number;
  originalPath: string;
}

const PUBLISHED_PREFIX = 'media/';

export type ProfileImageKind = 'avatar' | 'banner' | 'mobileBanner';
const PROFILE_IMAGE_MAX_SIDE: Record<ProfileImageKind, number> = { avatar: 800, banner: 2048, mobileBanner: 1200 };
const MAX_SOURCE_BYTES = 200 * 1024 * 1024;

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export class MediaLibrary {
  constructor(private mediaStoreDir: string) {
    fs.mkdirSync(this.mediaStoreDir, { recursive: true });
  }

  public get rootDir(): string {
    return this.mediaStoreDir;
  }

  /**
   * Imports a local JPEG or PNG: keeps the original, writes a web copy (≤ 2048 px) and a
   * thumbnail (≤ 480 px) with all metadata stripped, and returns their published URLs and hashes.
   * Decoding runs in a worker thread (imagePipeline.processImage), so a huge image can't freeze the app.
   */
  public async importPhoto(sourcePath: string, albumId: string): Promise<ImportedMedia> {
    const stat = fs.statSync(sourcePath);
    if (!stat.isFile()) throw new Error(`Not a file: ${sourcePath}`);
    if (stat.size > MAX_SOURCE_BYTES) throw new Error('This file is larger than 200 MB.');
    const source = fs.readFileSync(sourcePath);
    const { web, thumb } = await processImage(source, { kind: 'web' });

    const safeAlbum = albumId.replace(/[^a-zA-Z0-9_-]/g, '');
    const albumDir = path.join(this.mediaStoreDir, 'albums', safeAlbum);
    fs.mkdirSync(albumDir, { recursive: true });

    const webHash = sha256Hex(web.buffer);
    const thumbHash = sha256Hex(thumb.buffer);
    const baseName = webHash.slice(0, 20);
    const webFile = `${baseName}.${web.extension}`;
    const thumbFile = `${baseName}.thumb.${thumb.extension}`;
    fs.writeFileSync(path.join(albumDir, webFile), web.buffer);
    fs.writeFileSync(path.join(albumDir, thumbFile), thumb.buffer);

    const originalsDir = path.join(this.mediaStoreDir, 'originals');
    fs.mkdirSync(originalsDir, { recursive: true });
    const originalExt = (path.extname(sourcePath).toLowerCase() || `.${web.extension}`).replace(/[^.a-z0-9]/g, '');
    const originalFile = path.join(originalsDir, `${sha256Hex(source).slice(0, 20)}${originalExt}`);
    if (!fs.existsSync(originalFile)) fs.writeFileSync(originalFile, source);

    return {
      url: `${PUBLISHED_PREFIX}albums/${safeAlbum}/${webFile}`,
      thumbUrl: `${PUBLISHED_PREFIX}albums/${safeAlbum}/${thumbFile}`,
      sha256: webHash,
      bytes: web.buffer.length,
      mimeType: web.mimeType,
      width: web.width,
      height: web.height,
      thumbSha256: thumbHash,
      thumbBytes: thumb.buffer.length,
      thumbWidth: thumb.width,
      thumbHeight: thumb.height,
      originalPath: originalFile,
    };
  }

  /**
   * Imports a local JPEG or PNG as the profile photo or banner: upright, resized and with all
   * metadata stripped. The file is named by its content, so a new image gets a new URL; the
   * previous one is removed by the next clean-up once the profile stops pointing at it.
   */
  public async importProfileImage(sourcePath: string, kind: ProfileImageKind): Promise<string> {
    const stat = fs.statSync(sourcePath);
    if (!stat.isFile()) throw new Error(`Not a file: ${sourcePath}`);
    if (stat.size > MAX_SOURCE_BYTES) throw new Error('This file is larger than 200 MB.');
    const encoded = await processImage(fs.readFileSync(sourcePath), { kind: 'fit', maxSide: PROFILE_IMAGE_MAX_SIDE[kind] });
    const dir = path.join(this.mediaStoreDir, 'profile');
    fs.mkdirSync(dir, { recursive: true });
    const file = `${kind}-${sha256Hex(encoded.buffer).slice(0, 20)}.${encoded.extension}`;
    fs.writeFileSync(path.join(dir, file), encoded.buffer);
    return `${PUBLISHED_PREFIX}profile/${file}`;
  }

  /**
   * Stores the image of a saved post. JPEG and PNG are re-encoded (upright, ≤ 2048 px, metadata
   * removed); GIF, WebP and AVIF are kept as they are. Returns its library URL (media/saved/...).
   */
  public async importSavedImage(buffer: Buffer, contentType = ''): Promise<string> {
    let data = buffer;
    let extension: string;
    if (detectImageFormat(buffer)) {
      const encoded = await processImage(buffer, { kind: 'fit', maxSide: WEB_MAX_SIDE });
      data = encoded.buffer;
      extension = encoded.extension;
    } else {
      const kept: Record<string, string> = { 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif' };
      const type = contentType.split(';')[0].trim().toLowerCase();
      if (!kept[type]) throw new Error(`Unsupported image type: ${type || 'unknown'}`);
      extension = kept[type];
      // Stored byte for byte, so it must really be that kind of image
      if (!KEPT_IMAGE_SIGNATURES[extension](buffer)) throw new Error('Not a valid image.');
    }
    const dir = path.join(this.mediaStoreDir, 'saved');
    fs.mkdirSync(dir, { recursive: true });
    const file = `${sha256Hex(data).slice(0, 20)}.${extension}`;
    fs.writeFileSync(path.join(dir, file), data);
    return `${PUBLISHED_PREFIX}saved/${file}`;
  }

  /** True for a photo URL that points at a file in this library (rather than the web). */
  public static isLocalUrl(url: string): boolean {
    return url.startsWith(PUBLISHED_PREFIX);
  }

  /**
   * The file on disk for a published `media/...` URL, or null if it isn't a safe library address
   * (see isSafeLocalMediaUrl) or would escape the library folder. The whole URL is checked: a
   * `?` or `#` is never cut off, so the path checked is the path used.
   */
  public resolveLocalUrl(url: string): string | null {
    if (!MediaLibrary.isLocalUrl(url) || !isSafeLocalMediaUrl(url)) return null;
    const relative = url.slice(PUBLISHED_PREFIX.length);
    const full = path.resolve(this.mediaStoreDir, relative);
    const root = path.resolve(this.mediaStoreDir) + path.sep;
    return full.startsWith(root) ? full : null;
  }

  /**
   * Deletes library files no photo uses any more: web copies and thumbnails not in `keepUrls`,
   * and originals not in `keepOriginals`. Returns how many files were removed.
   */
  public collectGarbage(keepUrls: Set<string>, keepOriginals: Set<string>): number {
    let removed = 0;
    const keepFiles = new Set<string>();
    for (const url of keepUrls) {
      const file = this.resolveLocalUrl(url);
      if (file) keepFiles.add(file);
    }
    for (const original of keepOriginals) keepFiles.add(path.resolve(original));
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.resolve(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
        } else if (!keepFiles.has(full)) {
          fs.rmSync(full, { force: true });
          removed++;
        }
      }
    };
    walk(path.join(this.mediaStoreDir, 'albums'));
    walk(path.join(this.mediaStoreDir, 'originals'));
    walk(path.join(this.mediaStoreDir, 'profile'));
    walk(path.join(this.mediaStoreDir, 'saved'));
    return removed;
  }

  /** Total size of the library on disk. */
  public storageUsage(): { files: number; bytes: number } {
    let files = 0;
    let bytes = 0;
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else {
          files++;
          bytes += fs.statSync(full).size;
        }
      }
    };
    walk(this.mediaStoreDir);
    return { files, bytes };
  }
}

// ---------------------------------------------------------------------------
// Library operations shared by the Studio UI, MCP tools and the persona context

/** The database calls the library operations need (StudioDatabase provides them). */
export interface MediaLibraryDb {
  addPhotoToAlbum(input: { albumId: string; url: string; caption?: string; media?: ImportedMedia }): { id: string };
  replacePhotoMedia(photoId: string, media: ImportedMedia): unknown;
  deletePhoto(photoId: string): void;
  deleteAlbum(albumId: string): void;
  getLocalMediaReferences(): { urls: Set<string>; originals: Set<string> };
  getLegacyLocalPhotos(): Array<{ id: string; albumId: string; url: string }>;
  getPhotoAlbumId(photoId: string): string | undefined;
  updateProfile(updates: { avatarUrl?: string; bannerUrl?: string; mobileBannerUrl?: string }): unknown;
  /** Saved posts' images: kept by clean-up, never published. */
  getSavedMediaReferences?(): Set<string>;
}

export interface ImportReport {
  added: string[];
  failed: Array<{ file: string; error: string }>;
}

/** Imports local files into an album, one photo each; files that can't be read are reported, not fatal. */
export async function importPhotosIntoAlbum(
  db: MediaLibraryDb,
  library: MediaLibrary,
  albumId: string,
  files: string[]
): Promise<ImportReport> {
  const report: ImportReport = { added: [], failed: [] };
  for (const file of files) {
    try {
      const media = await library.importPhoto(file, albumId);
      report.added.push(db.addPhotoToAlbum({ albumId, url: media.url, media }).id);
    } catch (err) {
      report.failed.push({ file: path.basename(file), error: err instanceof Error ? err.message : String(err) });
    }
  }
  return report;
}

/** Swaps a photo's image, keeping its id, caption and place; the old files are cleaned up. */
export async function replacePhotoImage(db: MediaLibraryDb, library: MediaLibrary, photoId: string, file: string): Promise<void> {
  const albumId = db.getPhotoAlbumId(photoId);
  if (!albumId) throw new Error(`Photo "${photoId}" not found.`);
  db.replacePhotoMedia(photoId, await library.importPhoto(file, albumId));
  cleanUpLibrary(db, library);
}

export function deletePhotoWithFiles(db: MediaLibraryDb, library: MediaLibrary, photoId: string): void {
  db.deletePhoto(photoId);
  cleanUpLibrary(db, library);
}

export function deleteAlbumWithFiles(db: MediaLibraryDb, library: MediaLibrary, albumId: string): void {
  db.deleteAlbum(albumId);
  cleanUpLibrary(db, library);
}

/**
 * Uploads a local image as the profile photo or banner and saves it on the profile straight away
 * (so the clean-up keeps it). The previous uploaded one, if any, is deleted: there is only ever one
 * of each.
 */
export async function setProfileImageFromFile(
  db: MediaLibraryDb,
  library: MediaLibrary,
  kind: ProfileImageKind,
  file: string
): Promise<string> {
  const url = await library.importProfileImage(file, kind);
  db.updateProfile(
    kind === 'avatar'
      ? { avatarUrl: url }
      : kind === 'mobileBanner'
        ? { mobileBannerUrl: url }
        : { bannerUrl: url }
  );
  cleanUpLibrary(db, library);
  return url;
}

/** Removes library files no photo uses any more. */
export function cleanUpLibrary(db: MediaLibraryDb, library: MediaLibrary): number {
  const { urls, originals } = db.getLocalMediaReferences();
  for (const url of db.getSavedMediaReferences?.() || []) urls.add(url);
  return library.collectGarbage(urls, originals);
}

/**
 * Photos imported before the Media Library were published as-is (full size, with camera and GPS
 * metadata). Re-process each one into an optimized, metadata-free copy, once. Files that can't be
 * processed (e.g. HEIC) are left as they were.
 */
export async function optimizeLegacyPhotos(db: MediaLibraryDb, library: MediaLibrary): Promise<number> {
  let converted = 0;
  for (const photo of db.getLegacyLocalPhotos()) {
    const file = library.resolveLocalUrl(photo.url);
    if (!file || !fs.existsSync(file)) continue;
    try {
      db.replacePhotoMedia(photo.id, await library.importPhoto(file, photo.albumId));
      converted++;
    } catch {
      // Unsupported or unreadable: keep publishing the original file
    }
  }
  if (converted > 0) cleanUpLibrary(db, library);
  return converted;
}
