import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StudioDatabase } from '../electron/db/database';

describe('Critique Gap Closures: SQLite Key Backup Status & Portable Feed Ranking', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        // Ignore Windows SQLite teardown lock
      }
    }
  });

  it('persists keyBackupStatus across restarts and reflects seed phrase, vault export, and reminder dismissal', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-backup-status-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'persona.sqlite');
    const db = new StudioDatabase(dbPath);

    const initial = db.getKeyBackupStatus();
    expect(initial.seedPhraseBackedUpAt).toBeUndefined();
    expect(initial.lastVaultExportAt).toBeUndefined();
    expect(initial.hasSocialGuardians).toBe(false);
    expect(initial.dismissedReminder).toBeUndefined();

    const afterSeed = db.recordKeyBackup({ seedPhraseBackedUpAt: '2026-12-03T10:00:00Z' });
    expect(afterSeed.seedPhraseBackedUpAt).toBe('2026-12-03T10:00:00Z');

    const afterVault = db.recordKeyBackup({ lastVaultExportAt: '2026-12-03T10:05:00Z', dismissedReminder: true });
    expect(afterVault.seedPhraseBackedUpAt).toBe('2026-12-03T10:00:00Z');
    expect(afterVault.lastVaultExportAt).toBe('2026-12-03T10:05:00Z');
    expect(afterVault.dismissedReminder).toBe(true);

    db.close();
    const db2 = new StudioDatabase(dbPath);
    const reloaded = db2.getKeyBackupStatus();
    expect(reloaded.seedPhraseBackedUpAt).toBe('2026-12-03T10:00:00Z');
    expect(reloaded.lastVaultExportAt).toBe('2026-12-03T10:05:00Z');
    expect(reloaded.dismissedReminder).toBe(true);
    db2.close();
  });

  it('persists custom gravity-decay FeedRankingConfig in SQLite for .circlestudio-vault portability', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-ranking-db-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'persona.sqlite');
    const db = new StudioDatabase(dbPath);

    expect(db.getFeedRankingConfig()).toBeNull();

    const custom = {
      mode: 'ranked',
      gravity: 2.2,
      commentWeight: 3.5,
      endorsementWeight: 1.0,
      closeFriendBoost: 7.5,
      interestBoost: 2.5,
      albumBoost: 1.5,
    };
    db.setFeedRankingConfig(custom);

    db.close();
    const db2 = new StudioDatabase(dbPath);
    expect(db2.getFeedRankingConfig()).toEqual(custom);
    db2.close();
  });
});
