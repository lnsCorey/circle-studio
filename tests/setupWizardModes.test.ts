import { describe, it, expect, afterEach } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { KeyCipher } from '../electron/security/keyVault';
import { StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import { SitePublisher } from '../electron/services/publisher';
import { configureGitHubSite, connectGitHub, getSetupStatus, publishGitHubSite } from '../electron/services/setupService';
import type { ActivePersonaContext } from '../electron/services/personaManager';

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
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function makeCtx(tmpDir: string): ActivePersonaContext {
  const db = new StudioDatabase(tmpDir, 'persona.sqlite', {
    keyCipher: makeMockMachineCipher('setup-modes-test'),
  });
  const siteGenerator = new StaticSiteGenerator(db);
  const sitePublisher = new SitePublisher(siteGenerator);
  return {
    persona: { id: 'default', label: 'Default', dbFile: 'persona.sqlite', createdAt: new Date().toISOString() },
    db,
    siteGenerator,
    sitePublisher,
  } as unknown as ActivePersonaContext;
}

describe('Multi-Mode Setup Wizard (Relay / GitHub Pages / Personal Web Host)', () => {
  it('defaults brand-new standalone personas to GitHub Pages (hubFeaturesEnabled=false) and unlocks Relay progress once configured', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-relay-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);

    const initial = await getSetupStatus(ctx);
    expect(initial.deployMethod).toBe('github');
    expect(initial.hubFeaturesEnabled).toBe(false);
    expect(initial.nextStep).toBe('profile');

    // Save profile + claim relay slot -> automatically unlocks hubFeaturesEnabled
    ctx.db.updateProfile({
      displayName: 'Alex',
      siteUrl: 'https://hub.example.com/alex',
      publishSettings: {
        deployMethod: 'relay',
        relayUrl: 'https://hub.example.com',
        relayHandle: 'alex',
      },
    });
    const afterClaim = await getSetupStatus(ctx);
    expect(afterClaim.deployMethod).toBe('relay');
    expect(afterClaim.hubFeaturesEnabled).toBe(true);
    expect(afterClaim.steps.find((s) => s.id === 'profile')?.state).toBe('done');
    expect(afterClaim.steps.find((s) => s.id === 'github')?.state).toBe('done');
    expect(afterClaim.steps.find((s) => s.id === 'site')?.state).toBe('done');
    expect(afterClaim.nextStep).toBe('published');

    // publishGitHubSite dispatches to relay when deployMethod === 'relay'
    let publishCalled = false;
    const pubRes = await publishGitHubSite(
      ctx,
      { userDataDir: tmpDir, tempDir: tmpDir },
      {
        publish: async () => {
          publishCalled = true;
          return { success: true, mode: 'relay', destination: 'https://hub.example.com/alex', filesPublished: 5, message: 'ok' };
        },
      }
    );
    expect(publishCalled).toBe(true);
    expect(pubRes.success).toBe(true);
    expect(pubRes.mode).toBe('relay');

    ctx.db.close();
  });

  it('tracks Personal Web Host (Advanced) progress and dispatches remote publish', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-remote-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);

    ctx.db.updateProfile({
      displayName: 'Jordan',
      siteUrl: 'https://jordan.example.org',
      publishSettings: {
        deployMethod: 'remote',
        protocol: 'sftp',
        host: 'sftp.jordan.example.org',
        port: 22,
        username: 'jordan',
        remotePath: '/public_html',
      },
    });

    const status = await getSetupStatus(ctx);
    expect(status.deployMethod).toBe('remote');
    expect(status.steps.find((s) => s.id === 'github')?.title).toBe('Personal Web Host');
    expect(status.steps.find((s) => s.id === 'github')?.state).toBe('done');
    expect(status.steps.find((s) => s.id === 'site')?.state).toBe('done');
    expect(status.nextStep).toBe('published');

    ctx.db.close();
  });

  it('preserves GitHub Pages (Intermediate) mode for personas with GitHub configured', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-gh-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);

    ctx.db.updateProfile({
      displayName: 'Sam',
      publishSettings: {
        deployMethod: 'github',
        githubOwner: 'samdev',
        githubRepo: 'samdev.github.io',
        githubToken: 'ghp_test_token',
      },
    });

    const status = await getSetupStatus(ctx, { checkGitHub: false });
    expect(status.deployMethod).toBe('github');
    expect(status.steps.find((s) => s.id === 'github')?.title).toBe('Connect GitHub');
    expect(status.steps.find((s) => s.id === 'github')?.state).toBe('done');

    ctx.db.close();
  });

  it('suggests a slugified repo name for secondary personas and supports custom owner/repo/branch + existing repo confirmation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-gh-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);
    ctx.persona.id = 'persona-pete';
    ctx.persona.label = 'Pete the PM';
    ctx.db.updateProfile(
      {
        displayName: 'Pete the PM',
        publishSettings: {
          deployMethod: 'github',
          githubToken: 'ghp_test_token',
        },
      },
      { allowPlaintext: true }
    );

    const status = await getSetupStatus(ctx, { checkGitHub: false });
    expect(status.isSecondaryPersona).toBe(true);
    expect(status.suggestedRepoName).toBe('pete-the-pm');

    const calls: Array<{ owner: string; repo: string; isOrg?: boolean }> = [];
    const fakeGithub = {
      getGitHubUser: async () => ({ login: 'lnscorey', name: 'Corey' }),
      createPagesRepo: async (_token: string, owner: string, repo: string, opts?: { isOrg?: boolean }) => {
        calls.push({ owner, repo, isOrg: opts?.isOrg });
        if (repo === 'existing-nonempty') {
          return {
            status: 'exists' as const,
            owner,
            repo,
            defaultBranch: 'main',
            canPush: true,
            isEmpty: false,
            publishedByStudio: false,
          };
        }
        return {
          status: 'created' as const,
          owner,
          repo,
          defaultBranch: 'main',
        };
      },
      getPagesBuildStatus: async () => ({ status: 'built' as const }),
    };

    // Custom org + repo + branch
    const res = await configureGitHubSite(
      ctx,
      { owner: 'my-webring-org', repoName: 'pete-the-pm', branch: 'gh-pages' },
      { github: fakeGithub }
    );
    expect(res.owner).toBe('my-webring-org');
    expect(res.repo).toBe('pete-the-pm');
    expect(res.branch).toBe('gh-pages');
    expect(res.siteUrl).toBe('https://my-webring-org.github.io/pete-the-pm');
    expect(ctx.db.getProfile().handle).toBe('pete-the-pm@my-webring-org.github.io');
    expect(calls[0]).toEqual({ owner: 'my-webring-org', repo: 'pete-the-pm', isOrg: true });

    // Existing non-empty repo requires confirmation
    await expect(
      configureGitHubSite(ctx, { repoName: 'existing-nonempty' }, { github: fakeGithub })
    ).rejects.toThrow(/won't overwrite/);

    // Confirmed existing repo succeeds
    const confirmed = await configureGitHubSite(
      ctx,
      { repoName: 'existing-nonempty', allowExistingRepo: true },
      { github: fakeGithub }
    );
    expect(confirmed.owner).toBe('lnscorey');
    expect(confirmed.repo).toBe('existing-nonempty');
    expect(confirmed.branch).toBe('gh-pages');

    ctx.db.close();
  });

  it('does not treat a default exportPath on a new named persona as Local mode or skip Hosting', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-export-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);
    ctx.db.updateProfile({
      displayName: 'Player Number Two',
      publishSettings: {
        exportPath: path.join(tmpDir, 'exported-site'),
      },
    });

    const status = await getSetupStatus(ctx, { checkGitHub: false });
    expect(status.deployMethod).toBe('github');
    expect(status.hubFeaturesEnabled).toBe(false);
    expect(status.steps.find((s) => s.id === 'profile')?.state).toBe('done');
    expect(status.steps.find((s) => s.id === 'github')?.state).toBe('todo');
    expect(status.nextStep).toBe('github');

    // Connecting a Webring Hub automatically unlocks per-persona Hub features
    ctx.db.saveWebringHubs([
      {
        url: 'https://hub.example.org',
        title: 'Community Hub',
        addedAt: new Date().toISOString(),
        listMe: true,
        state: 'listed',
        pingEnabled: true,
      },
    ]);
    const afterHub = await getSetupStatus(ctx, { checkGitHub: false });
    expect(afterHub.hubFeaturesEnabled).toBe(true);

    ctx.db.close();
  });

  it('switches deployMethod to github and exposes githubLogin immediately after connectGitHub', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-gh-token-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);
    ctx.db.updateProfile({
      displayName: 'Player Number Two',
      publishSettings: { deployMethod: 'relay' },
    });

    const fakeGithub = {
      getGitHubUser: async () => ({ login: 'lnscorey', name: 'Corey' }),
      createPagesRepo: async () => ({ status: 'created' as const, owner: 'lnscorey', repo: 'test', defaultBranch: 'main' }),
      getPagesBuildStatus: async () => ({ status: 'built' as const }),
    };

    const user = await connectGitHub(ctx, 'ghp_test_token_123', { github: fakeGithub });
    expect(user.login).toBe('lnscorey');

    const status = await getSetupStatus(ctx, { checkGitHub: true }, { github: fakeGithub });
    expect(status.deployMethod).toBe('github');
    expect(status.githubLogin).toBe('lnscorey');
    expect(status.steps.find((s) => s.id === 'github')?.state).toBe('done');
    expect(status.nextStep).toBe('site');

    ctx.db.close();
  });

  it('emits syntactically valid inline JavaScript in exported index.html', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-site-js-'));
    tempDirs.push(tmpDir);
    const outDir = path.join(tmpDir, 'out');
    const ctx = makeCtx(tmpDir);
    ctx.db.updateProfile({
      displayName: 'Player Number One',
      siteUrl: 'https://lnscorey.github.io/player-number-one',
    });
    ctx.siteGenerator.generateToDirectory(outDir);
    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    const scriptMatches = Array.from(html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi));
    expect(scriptMatches.length).toBeGreaterThan(0);
    for (const m of scriptMatches) {
      expect(() => new Function(m[1])).not.toThrow();
    }
    ctx.db.close();
  });
});
