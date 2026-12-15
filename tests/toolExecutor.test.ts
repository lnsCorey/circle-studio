import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import { executeSandboxedTool } from '../electron/services/toolExecutor';
import { PersonaManager } from '../electron/services/personaManager';
import { getMcpToolTier, WebringMcpServer } from '../electron/mcp/mcpServer';

describe('Toolsmith Phase 1: QuickJS-WASM Code Executor & MCP Tools', () => {
  let tmpDir: string;
  let db: StudioDatabase;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-toolsmith-'));
    db = new StudioDatabase(path.join(tmpDir, 'studio.db'));
    db.updateProfile({
      displayName: 'Ada Lovelace',
      handle: 'ada',
      siteUrl: 'https://ada.example',
      bio: 'Analytical Engine architect',
      interests: ['math', 'compilers'],
    });
    db.createItem({
      type: 'post',
      title: 'Notes on the Engine',
      commentary: 'First algorithm written for a machine.',
      tags: ['math', 'computing'],
    });
    db.createItem({
      type: 'post',
      title: 'Friends-Only Secret',
      commentary: 'Should stay private from read:own-items',
      tags: ['secret'],
      audience: 'friends',
    });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('executes a capability-scoped script, captures logs, and returns structured outputs', async () => {
    const result = await executeSandboxedTool(db, {
      capabilities: [
        'read:profile',
        'read:own-items',
        'write:memory-note',
        'write:draft-post',
        'emit:static-block',
      ],
      input: { tag: 'math' },
      code: `
        const profile = studio.getProfile();
        const items = studio.getOwnItems({ tag: input.tag });
        console.log('Matched items:', items.length);

        studio.emitMemoryNote({
          title: 'Digest for ' + profile.displayName,
          body: 'Found ' + items.length + ' posts tagged #' + input.tag,
          tags: ['digest', input.tag],
        });

        studio.emitDraftPost({
          title: 'Weekly Roundup',
          commentary: items.map(i => '- ' + i.title).join('\\n'),
          tags: ['roundup'],
        });

        studio.emitStaticBlock({
          id: 'math-index',
          title: 'Math Index',
          markdown: '### Math Posts\\n' + items.map(i => '- ' + i.title).join('\\n'),
        });

        return {
          author: profile.displayName,
          count: items.length,
          titles: items.map(i => i.title),
        };
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.logs).toEqual(['Matched items: 1']);
    expect(result.value).toEqual({
      author: 'Ada Lovelace',
      count: 1,
      titles: ['Notes on the Engine'],
    });
    expect(result.emittedNotes).toHaveLength(1);
    expect(result.emittedNotes[0].title).toBe('Digest for Ada Lovelace');
    expect(result.emittedDrafts).toHaveLength(1);
    expect(result.emittedDrafts[0].title).toBe('Weekly Roundup');
    expect(result.emittedStaticBlocks).toEqual([
      {
        id: 'math-index',
        title: 'Math Index',
        markdown: '### Math Posts\n- Notes on the Engine',
        placement: 'profile',
      },
    ]);
    // Dry-run by default: memory notes are NOT persisted unless applyMemoryNotes: true
    expect(db.listMemoryNotes()).toHaveLength(0);
  });

  it('persists emitted memory notes only when applyMemoryNotes is true', async () => {
    const result = await executeSandboxedTool(db, {
      capabilities: ['write:memory-note'],
      applyMemoryNotes: true,
      code: `
        studio.emitMemoryNote({
          title: 'Persisted Tool Note',
          body: 'Saved via applyMemoryNotes.',
          tags: ['summary'],
        });
        return true;
      `,
    });

    expect(result.ok).toBe(true);
    const notes = db.listMemoryNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe('Persisted Tool Note');
    expect(notes[0].tags).toContain('toolsmith');
    expect(notes[0].tags).toContain('summary');
  });

  it('enforces least-privilege capabilities and never exposes private keys or friends-only items', async () => {
    // Without read:own-items or read:friends-feed, those methods must not exist on `studio`
    const denied = await executeSandboxedTool(db, {
      capabilities: ['read:profile'],
      code: `
        const p = studio.getProfile();
        return {
          hasOwnItems: typeof studio.getOwnItems,
          hasFriendsFeed: typeof studio.getFriendsFeed,
          hasEmitNote: typeof studio.emitMemoryNote,
          hasPrivateKey: 'privateKeyPem' in p || 'publishSettings' in p,
          displayName: p.displayName,
        };
      `,
    });

    expect(denied.ok).toBe(true);
    expect(denied.value).toEqual({
      hasOwnItems: 'undefined',
      hasFriendsFeed: 'undefined',
      hasEmitNote: 'undefined',
      hasPrivateKey: false,
      displayName: 'Ada Lovelace',
    });

    // Even WITH read:own-items, friends-only items must be excluded
    const itemsCheck = await executeSandboxedTool(db, {
      capabilities: ['read:own-items'],
      code: `return studio.getOwnItems().map(i => i.title);`,
    });
    expect(itemsCheck.ok).toBe(true);
    expect(itemsCheck.value).toEqual(['Notes on the Engine']);
  });

  it('blocks adversarial sandbox escapes (Node globals, require, process, fetch, Buffer)', async () => {
    const escapeAttempt = await executeSandboxedTool(db, {
      capabilities: [],
      code: `
        return {
          requireType: typeof require,
          processType: typeof process,
          fetchType: typeof fetch,
          bufferType: typeof Buffer,
          fsType: typeof fs,
        };
      `,
    });

    expect(escapeAttempt.ok).toBe(true);
    expect(escapeAttempt.value).toEqual({
      requireType: 'undefined',
      processType: 'undefined',
      fetchType: 'undefined',
      bufferType: 'undefined',
      fsType: 'undefined',
    });

    const requireCrash = await executeSandboxedTool(db, {
      capabilities: [],
      code: `return require('fs').readFileSync('/etc/passwd', 'utf8');`,
    });
    expect(requireCrash.ok).toBe(false);
    expect(requireCrash.error).toBeTruthy();
  });

  it('terminates infinite loops cleanly via QuickJS interrupt handler', async () => {
    const start = Date.now();
    const res = await executeSandboxedTool(db, {
      capabilities: [],
      timeoutMs: 250,
      code: `while (true) {}`,
    });
    const elapsed = Date.now() - start;

    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/timed out|interrupted/i);
    expect(elapsed).toBeLessThan(3000);
  });

  it('stores user_tools locally in SQLite and never exports them in signed site bundles', () => {
    const saved = db.saveUserTool({
      name: 'Tag Counter',
      description: 'Counts tags across own posts',
      code: 'return studio.getOwnItems().length;',
      capabilities: ['read:own-items'],
    });

    expect(saved.id).toMatch(/^tool-/);
    expect(db.listUserTools()).toHaveLength(1);
    expect(db.getUserTool(saved.id)?.name).toBe('Tag Counter');

    // Update existing tool
    const updated = db.saveUserTool({
      id: saved.id,
      name: 'Tag Counter v2',
      code: 'return studio.getOwnItems().length + 1;',
      capabilities: ['read:own-items'],
    });
    expect(updated.id).toBe(saved.id);
    expect(updated.name).toBe('Tag Counter v2');

    // Verify signed site bundle never leaks user_tools code or names
    const bundleJson = JSON.stringify(db.buildSignedSiteBundle());
    expect(bundleJson).not.toContain('Tag Counter v2');
    expect(bundleJson).not.toContain('studio.getOwnItems');

    expect(db.deleteUserTool(saved.id)).toBe(true);
    expect(db.listUserTools()).toHaveLength(0);
  });

  it('exposes list, save, run, and delete user tools via MCP with proper tiers', async () => {
    expect(getMcpToolTier('webring_list_user_tools')).toBe('read');
    expect(getMcpToolTier('webring_save_user_tool')).toBe('outward');
    expect(getMcpToolTier('webring_run_user_tool')).toBe('outward');
    expect(getMcpToolTier('webring_delete_user_tool')).toBe('local-write');

    const pmDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-toolsmith-mcp-'));
    const pm = new PersonaManager(pmDir);
    const mcp = new WebringMcpServer(pm, pmDir);

    try {
      const saveResp = await mcp.executeToolCall('webring_save_user_tool', {
        name: 'Echo Input',
        description: 'Returns doubled input value',
        code: 'return { doubled: (input.n || 0) * 2 };',
        capabilities: [],
      });
      expect(saveResp.isError).toBeUndefined();
      const savePayload = JSON.parse(saveResp.content[0].text);
      const toolId = savePayload.tool.id as string;
      expect(toolId).toMatch(/^tool-/);

      const listResp = await mcp.executeToolCall('webring_list_user_tools', {});
      expect(listResp.isError).toBeUndefined();
      const listPayload = JSON.parse(listResp.content[0].text);
      expect(listPayload.count).toBe(1);

      const runResp = await mcp.executeToolCall('webring_run_user_tool', {
        toolId,
        input: { n: 21 },
      });
      expect(runResp.isError).toBeUndefined();
      const runPayload = JSON.parse(runResp.content[0].text);
      expect(runPayload.ok).toBe(true);
      expect(runPayload.value).toEqual({ doubled: 42 });

      const delResp = await mcp.executeToolCall('webring_delete_user_tool', { toolId });
      expect(delResp.isError).toBeUndefined();
      const delPayload = JSON.parse(delResp.content[0].text);
      expect(delPayload.deleted).toBe(true);
    } finally {
      pm.closeAll();
      try {
        fs.rmSync(pmDir, { recursive: true, force: true });
      } catch {
        // Windows may hold sqlite file briefly
      }
    }
  });

  it('Phase 2: applies profile static blocks idempotently and renders signed layout + standalone CSP-safe subpages', async () => {
    const gen = new StaticSiteGenerator(db);
    const fpBefore = gen.contentFingerprint();

    // Run tool with applyStaticBlocks: true emitting both a profile widget and a standalone subpage
    const res = await executeSandboxedTool(db, {
      capabilities: ['read:own-items', 'emit:static-block'],
      applyStaticBlocks: true,
      code: `
        const items = studio.getOwnItems();
        studio.emitStaticBlock({
          id: 'reading-shelf',
          title: 'Reading Shelf',
          placement: 'profile',
          markdown: '### Featured\\n' + items.map(i => '- **' + i.title + '**').join('\\n'),
        });
        studio.emitStaticBlock({
          id: 'bookshelf',
          title: 'Full Bookshelf',
          placement: 'page',
          markdown: '| Title | Tags |\\n| --- | --- |\\n' + items.map(i => '| ' + i.title + ' | ' + i.tags.join(', ') + ' |').join('\\n'),
        });
        return items.length;
      `,
    });

    expect(res.ok).toBe(true);
    expect(res.appliedStaticBlocks).toEqual([
      { id: 'reading-shelf', placement: 'profile', target: 'layout:tool-block-reading-shelf' },
      { id: 'bookshelf', placement: 'page', target: 'pages/bookshelf/index.html' },
    ]);

    // Profile layout now contains the signed text block
    const bundle = db.buildSignedSiteBundle({ publish: true });
    const widget = bundle.profile.layout?.find((b) => b.id === 'tool-block-reading-shelf');
    expect(widget).toBeDefined();
    expect(widget?.type).toBe('text');
    expect(widget?.title).toBe('Reading Shelf');

    // Re-running updates the existing layout block in place (no duplicate blocks)
    await executeSandboxedTool(db, {
      capabilities: ['emit:static-block'],
      applyStaticBlocks: true,
      code: `
        studio.emitStaticBlock({
          id: 'reading-shelf',
          title: 'Reading Shelf v2',
          placement: 'profile',
          markdown: 'Updated shelf.',
        });
      `,
    });
    const layoutCount = (db.getProfile().layout || []).filter(
      (b) => b.id === 'tool-block-reading-shelf'
    ).length;
    expect(layoutCount).toBe(1);

    // Fingerprint changes when tool page is added
    const fpAfter = gen.contentFingerprint();
    expect(fpAfter).not.toBe(fpBefore);

    // Export static site and verify /pages/bookshelf/index.html
    const outDir = path.join(tmpDir, 'site-out');
    const generated = gen.generateToDirectory(outDir);
    expect(generated.filesWritten).toContain('pages/bookshelf/index.html');

    const pageHtml = fs.readFileSync(path.join(outDir, 'pages/bookshelf/index.html'), 'utf8');
    expect(pageHtml).toContain("default-src 'none'");
    expect(pageHtml).not.toContain('<script');
    expect(pageHtml).toContain('Full Bookshelf');
    expect(pageHtml).toContain('Notes on the Engine');
    expect(pageHtml).toContain('<table>');

    // Deleting the tool page removes the stale static file on next export
    expect(db.deleteToolPage('bookshelf')).toBe(true);
    const regenerated = gen.generateToDirectory(outDir);
    expect(regenerated.filesWritten).not.toContain('pages/bookshelf/index.html');
    expect(fs.existsSync(path.join(outDir, 'pages/bookshelf/index.html'))).toBe(false);
  });

  it('Phase 2 adversarial: neutralizes XSS payloads in tool-emitted static pages', async () => {
    const res = await executeSandboxedTool(db, {
      capabilities: ['emit:static-block'],
      applyStaticBlocks: true,
      code: `
        studio.emitStaticBlock({
          id: 'xss-probe',
          title: '<script>alert(1)</script>Probe',
          placement: 'page',
          markdown: '<script>alert(1)</script>\\n<img src=x onerror=alert(2)>\\n[click me](javascript:alert(3))',
        });
      `,
    });
    expect(res.ok).toBe(true);

    const outDir = path.join(tmpDir, 'site-xss');
    const gen = new StaticSiteGenerator(db);
    gen.generateToDirectory(outDir);

    const html = fs.readFileSync(path.join(outDir, 'pages/xss-probe/index.html'), 'utf8');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('javascript:alert');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
