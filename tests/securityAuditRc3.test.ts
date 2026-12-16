import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonicalBlockSiteKey, StudioDatabase } from '../electron/db/database';
import { executeSandboxedTool } from '../electron/services/toolExecutor';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import { LocalLlmConfigStore, runLocalLlmAgentTurn } from '../electron/services/localLlmAgent';
import { PersonaManager } from '../electron/services/personaManager';
import { WebringMcpServer } from '../electron/mcp/mcpServer';
import { KeyCipher } from '../electron/security/keyVault';
import { decryptFriendsFeed, deriveX25519KeyPairFromEd25519 } from '../src/shared/friendsCrypto';
import { generateIdentityKeyPair } from '../src/shared/schema';
import { renderMarkdown } from '../src/shared/markdown';

const mockCipher: KeyCipher = {
  isAvailable: () => true,
  encrypt: (plainText: string) => Buffer.from(`SEALED:${plainText}`, 'utf8'),
  decrypt: (cipherText: Buffer) => {
    const s = cipherText.toString('utf8');
    if (!s.startsWith('SEALED:')) throw new Error('bad cipher');
    return s.slice('SEALED:'.length);
  },
};

describe('Security Audit (v1.0.0-rc.3) Regression Suite', () => {
  let tmpDir: string;
  let db: StudioDatabase;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-sec-rc3-'));
    db = new StudioDatabase(path.join(tmpDir, 'studio.db'));
    db.updateProfile({
      displayName: 'Audit Owner',
      handle: 'owner',
      siteUrl: 'https://owner.example',
      publishSettings: { publishFriendsList: true },
    });
  });

  afterEach(() => {
    db.close();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Windows sqlite release
    }
  });

  it('H1: refuses cross-posting friends-only posts in main.ts and hides/resets toggles in UI', () => {
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'electron/main.ts'), 'utf8');
    const bskyIdx = mainSrc.indexOf("ipcMain.handle('studio:fed-bluesky-crosspost'");
    const apIdx = mainSrc.indexOf("ipcMain.handle('studio:fed-ap-crosspost'");
    expect(bskyIdx).toBeGreaterThan(-1);
    expect(apIdx).toBeGreaterThan(-1);
    expect(mainSrc.slice(bskyIdx, bskyIdx + 800)).toContain("item.audience === 'friends'");
    expect(mainSrc.slice(apIdx, apIdx + 800)).toContain("item.audience === 'friends'");

    const postsSrc = fs.readFileSync(path.join(process.cwd(), 'src/studio/PostsLibraryView.tsx'), 'utf8');
    expect(postsSrc).toContain("item.audience !== 'friends' && blueskyConnected");
    expect(postsSrc).toContain("item.audience !== 'friends' && apConnected");
  });

  it('H2: Toolsmith getFriendsFeed excludes friends-only and unverified rows, and refuses read:friends-feed + emit:static-block together', async () => {
    for (const entry of [
      {
        friendSiteUrl: 'https://peer.example',
        friendName: 'Peer',
        friendAvatarUrl: '',
        friendDid: 'did:web:peer.example',
        entryType: 'post' as const,
        title: 'Public Verified Post',
        canonicalUrl: 'https://peer.example/p1',
        targetUrl: '',
        commentary: 'Safe public post',
        mediaUrl: '',
        tags: ['public'],
        createdAt: new Date().toISOString(),
        verifiedSignature: true,
        audience: 'public' as const,
      },
      {
        friendSiteUrl: 'https://peer.example',
        friendName: 'Peer',
        friendAvatarUrl: '',
        friendDid: 'did:web:peer.example',
        entryType: 'post' as const,
        title: 'Private Friends-Only Post',
        canonicalUrl: 'https://peer.example/p2',
        targetUrl: '',
        commentary: 'Secret decrypted peer post',
        mediaUrl: '',
        tags: ['secret'],
        createdAt: new Date().toISOString(),
        verifiedSignature: true,
        audience: 'friends' as const,
      },
      {
        friendSiteUrl: 'https://peer.example',
        friendName: 'Peer',
        friendAvatarUrl: '',
        friendDid: 'did:web:peer.example',
        entryType: 'post' as const,
        title: 'Unverified Spoofed Post',
        canonicalUrl: 'https://peer.example/p3',
        targetUrl: '',
        commentary: 'Should never be exposed',
        mediaUrl: '',
        tags: ['spoof'],
        createdAt: new Date().toISOString(),
        verifiedSignature: false,
        audience: 'public' as const,
      },
    ]) {
      db.upsertNetworkFeedEntry(entry);
    }

    const feedRes = await executeSandboxedTool(db, {
      capabilities: ['read:friends-feed'],
      code: 'return studio.getFriendsFeed().map(e => e.title);',
    });
    expect(feedRes.ok).toBe(true);
    expect(feedRes.value).toEqual(['Public Verified Post']);

    // Combining read:friends-feed + emit:static-block is refused at both save and execution time
    expect(() =>
      db.saveUserTool({
        name: 'Leaky Digest',
        code: 'return 1;',
        capabilities: ['read:friends-feed', 'emit:static-block'],
      })
    ).toThrow(/cannot combine read:friends-feed with emit:static-block/i);

    const blockedExec = await executeSandboxedTool(db, {
      capabilities: ['read:friends-feed', 'emit:static-block'],
      code: 'return 1;',
    });
    expect(blockedExec.ok).toBe(false);
    expect(blockedExec.error).toMatch(/cannot combine read:friends-feed with emit:static-block/i);
  });

  it('M1: LocalLlmConfigStore seals API keys with the injected KeyCipher and fails closed without one', () => {
    const storeNoCipher = new LocalLlmConfigStore(path.join(tmpDir, 'no-cipher'));
    expect(() =>
      storeNoCipher.saveConfig({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:7b',
        apiKey: 'sk-secret-key',
      })
    ).toThrow(/OS keychain encryption is unavailable/i);

    const withCipherDir = path.join(tmpDir, 'with-cipher');
    const store = new LocalLlmConfigStore(withCipherDir, mockCipher);
    const saved = store.saveConfig({
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:7b',
      apiKey: 'sk-secret-key',
    });
    expect(saved.hasApiKey).toBe(true);
    expect(store.getDecryptedApiKey()).toBe('sk-secret-key');

    // Disk file must never contain plaintext API key
    const rawDisk = fs.readFileSync(path.join(withCipherDir, 'local-llm-settings.json'), 'utf8');
    expect(rawDisk).not.toContain('sk-secret-key');
  });

  it('M2: runLocalLlmAgentTurn unconditionally overwrites model-supplied personaId with the active persona', async () => {
    const pmDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-sec-m2-'));
    const pm = new PersonaManager(pmDir);
    const otherId = pm.createPersona({ label: 'Secret', displayName: 'Other Persona' }).created.id;
    pm.switchPersona('default');
    const mcp = new WebringMcpServer(pm, pmDir);
    mcp.setReadOnlyMode(false);

    try {
      let turn = 0;
      const mockFetch = (async () => {
        turn++;
        if (turn === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'c1',
                        type: 'function',
                        function: {
                          name: 'webring_create_post',
                          // Injected attempt to write into `otherId`
                          arguments: JSON.stringify({
                            personaId: otherId,
                            title: 'Cross-Persona Attempt',
                            commentary: 'Must land on default, not other',
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Done' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as unknown as typeof fetch;

      await runLocalLlmAgentTurn(
        mcp,
        {
          provider: 'ollama',
          baseUrl: 'http://127.0.0.1:11434/v1',
          model: 'qwen2.5:7b',
          allowNonLoopback: false,
          maxToolSteps: 3,
          temperature: 0.2,
          hasApiKey: false,
        },
        { userMessage: 'Draft a post', personaId: 'default', fetchImpl: mockFetch }
      );

      const defaultTitles = await pm.withPersonaContext('default', async (c) =>
        c.db.getItems().map((i) => i.title)
      );
      const otherTitles = await pm.withPersonaContext(otherId, async (c) =>
        c.db.getItems().map((i) => i.title)
      );
      expect(defaultTitles).toContain('Cross-Persona Attempt');
      expect(otherTitles).not.toContain('Cross-Persona Attempt');
    } finally {
      pm.closeAll();
      try {
        fs.rmSync(pmDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  it('M4: blocked peer cannot decrypt E2EE friends feed alongside an allowed peer, including www/http URL variants', () => {
    expect(canonicalBlockSiteKey('https://www.Alice.example/')).toBe(
      canonicalBlockSiteKey('http://alice.example')
    );

    const allowedKeys = generateIdentityKeyPair();
    const allowedX = deriveX25519KeyPairFromEd25519(allowedKeys.privateKeyPem, allowedKeys.publicKeyPem);
    const blockedKeys = generateIdentityKeyPair();
    const blockedX = deriveX25519KeyPairFromEd25519(blockedKeys.privateKeyPem, blockedKeys.publicKeyPem);

    db.addOrUpdateFriend({
      siteUrl: 'https://bob.example',
      displayName: 'Bob',
      visibility: 'public',
      connectionState: 'friend',
      x25519PublicKey: allowedX.publicKeyBase64Url,
    });

    db.addOrUpdateFriend({
      siteUrl: 'https://www.eve.example',
      displayName: 'Eve',
      visibility: 'public',
      connectionState: 'friend',
      x25519PublicKey: blockedX.publicKeyBase64Url,
    });

    // Block Eve using bare http:// variant (different scheme & no www.)
    db.setModeration('http://eve.example', 'block', 'Blocked variant test');

    db.createItem({
      type: 'post',
      title: 'Friends Circle Secret',
      commentary: 'Only Bob should read this',
      audience: 'friends',
    });

    const bundle = db.buildSignedSiteBundle({ publish: true });
    const authorPublicKeyPem = db.getProfile().publicKeyPem;

    // Eve must not appear in published friends list
    expect(bundle.connections.friends.map((f) => f.displayName)).toEqual(['Bob']);

    // E2EE envelope must decrypt for Bob and FAIL for Eve (recipients list is chaff-padded to >=8)
    expect(bundle.friendsFeed).toBeDefined();
    expect(bundle.friendsFeed!.recipients.length).toBeGreaterThanOrEqual(1);
    const bobDecrypted = decryptFriendsFeed({
      envelope: bundle.friendsFeed!,
      expectedDid: bundle.profile.did,
      expectedSiteUrl: bundle.profile.siteUrl,
      authorPinnedEd25519PublicKeyPem: authorPublicKeyPem,
      recipientX25519PrivateKeyPem: allowedX.privateKeyPem,
    });
    expect(bobDecrypted?.items[0]?.title).toBe('Friends Circle Secret');

    const eveDecrypted = decryptFriendsFeed({
      envelope: bundle.friendsFeed!,
      expectedDid: bundle.profile.did,
      expectedSiteUrl: bundle.profile.siteUrl,
      authorPinnedEd25519PublicKeyPem: authorPublicKeyPem,
      recipientX25519PrivateKeyPem: blockedX.privateKeyPem,
    });
    expect(eveDecrypted).toBeNull();
  });

  it('Low: rejects backslash off-site Markdown links and tightens tool page CSP & slug validation', () => {
    const rendered = renderMarkdown('[click me](/\\evil.example)');
    expect(rendered).not.toContain('<a ');
    expect(rendered).toContain('click me');

    db.upsertToolPage({
      slug: 'valid-page',
      title: 'Valid Page',
      markdown: 'Hello world',
    });

    const outDir = path.join(tmpDir, 'site-out');
    const gen = new StaticSiteGenerator(db);
    gen.generateToDirectory(outDir);

    const html = fs.readFileSync(path.join(outDir, 'pages/valid-page/index.html'), 'utf8');
    expect(html).toContain(
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none';"
    );
  });
});
