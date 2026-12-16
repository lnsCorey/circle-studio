import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StudioDatabase } from '../electron/db/database';
import {
  decryptMobilePayload,
  encryptMobilePayload,
  pairMobileDevice,
  revokeMobileDevice,
  syncMobileBridgeForHub,
} from '../electron/services/mobileBridgeService';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Mobile Companion Phase 2: E2EE Pairing, Snapshot Push & Auto-Publishing Command Poller', () => {
  let tmpDir: string;
  let db: StudioDatabase;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-mobile-bridge-'));
    db = new StudioDatabase(path.join(tmpDir, 'studio.db'));
    db.updateProfile({
      displayName: 'Corey Lines',
      handle: 'corey',
      bio: 'Building sovereign Small Web tools.',
      location: 'Earth',
      siteUrl: 'https://corey.example',
    });
    db.addOrUpdateFriend({
      siteUrl: 'https://alice.example',
      displayName: 'Alice',
      bio: 'IndieWeb friend',
      visibility: 'public',
    });
    db.addOrUpdateFriend({
      siteUrl: 'https://blocked.example',
      displayName: 'Blocked Bob',
      bio: 'Should not appear on mobile',
      visibility: 'public',
    });
    db.setModeration('https://blocked.example', 'block', 'test block');
    db.upsertNetworkFeedEntry({
      friendSiteUrl: 'https://alice.example',
      friendName: 'Alice',
      friendAvatarUrl: '',
      friendDid: 'did:web:alice.example',
      entryType: 'post',
      title: 'Hello from Alice',
      canonicalUrl: 'https://alice.example/p1',
      targetUrl: '',
      commentary: 'Decrypted friends-only update',
      mediaUrl: '',
      tags: ['indieweb'],
      createdAt: new Date().toISOString(),
      verifiedSignature: true,
      audience: 'friends',
    });
  });

  afterEach(() => {
    db.close();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it('pairs a phone via signed Hub registration, pushes E2EE snapshots, executes allowlisted commands with auto-publish, and blocks disallowed actions', async () => {
    let lastSnapshotCiphertext = '';
    let queuedCommands: Array<{ id: number; deviceId: string; encryptedCommand: string }> = [];
    let ackedIds: number[] = [];

    const mockFetch = (async (url: string | URL, init?: RequestInit) => {
      const s = String(url);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (s.endsWith('/v1/device/register')) {
        expect(body.ownerDid).toBe('did:web:corey.example');
        expect(body.allowAutoPublish).toBe(true);
        expect(body.signature).toBeTruthy();
        return jsonRes({ ok: true });
      }
      if (s.endsWith('/v1/snapshot/push')) {
        lastSnapshotCiphertext = body.encryptedPayload;
        return jsonRes({ ok: true, snapshotVersion: 1 });
      }
      if (s.endsWith('/v1/commands/pull')) {
        return jsonRes({ ok: true, count: queuedCommands.length, commands: queuedCommands });
      }
      if (s.endsWith('/v1/commands/ack')) {
        ackedIds = body.ids;
        queuedCommands = [];
        return jsonRes({ ok: true, deleted: ackedIds.length });
      }
      if (s.endsWith('/v1/device/revoke')) {
        return jsonRes({ ok: true, status: 'revoked' });
      }
      throw new Error(`Unexpected URL: ${s}`);
    }) as unknown as typeof fetch;

    // 1. Pair mobile device
    const paired = await pairMobileDevice(db, {
      hubUrl: 'https://hub.example',
      deviceLabel: 'Corey iPhone',
      allowAutoPublish: true,
      fetchImpl: mockFetch,
    });
    expect(paired.device.status).toBe('active');
    expect(paired.pairingUrl).toMatch(/^https:\/\/hub\.example\/app\/#pair=/);
    expect(paired.pairingPin).toMatch(/^\d{6}$/);

    // Verify paired_mobile_devices never leaks into signed static site bundle
    const bundleJson = JSON.stringify(db.buildSignedSiteBundle({ publish: true }));
    expect(bundleJson).not.toContain(paired.device.deviceId);
    expect(bundleJson).not.toContain('Corey iPhone');

    // Decode QR fragment to get phone's AES-GCM bridge key
    const fragB64 = paired.pairingUrl.split('#pair=')[1];
    const phoneCreds = JSON.parse(Buffer.from(fragB64, 'base64url').toString('utf8')) as {
      bridgeKey: string;
      deviceId: string;
    };

    // 2. Simulate phone queuing 3 commands: create_post, set_now, and an adversarial disallowed action
    queuedCommands = [
      {
        id: 101,
        deviceId: phoneCreds.deviceId,
        encryptedCommand: encryptMobilePayload(
          {
            action: 'create_post',
            title: 'Posted from the train',
            commentary: 'Sent via E2EE Mobile PWA!',
            tags: ['mobile'],
            audience: 'public',
          },
          phoneCreds.bridgeKey
        ),
      },
      {
        id: 102,
        deviceId: phoneCreds.deviceId,
        encryptedCommand: encryptMobilePayload(
          { action: 'set_now', nowText: 'Testing Mobile Companion PWA' },
          phoneCreds.bridgeKey
        ),
      },
      {
        id: 103,
        deviceId: phoneCreds.deviceId,
        encryptedCommand: encryptMobilePayload(
          { action: 'rotate_keys' },
          phoneCreds.bridgeKey
        ),
      },
      {
        id: 104,
        deviceId: phoneCreds.deviceId,
        encryptedCommand: encryptMobilePayload(
          {
            action: 'add_friend',
            siteUrl: 'https://carol.example/',
            displayName: 'Carol',
            visibility: 'public',
          },
          phoneCreds.bridgeKey
        ),
      },
    ];

    // 3. Desktop syncs bridge -> executes valid commands, rejects rotate_keys, pushes E2EE snapshot, triggers auto-publish
    let autoPublishCalls = 0;
    const addedFriends: string[] = [];
    const summary = await syncMobileBridgeForHub(db, 'https://hub.example', {
      fetchImpl: mockFetch,
      onFriendAdded: (_id, siteUrl) => {
        addedFriends.push(siteUrl);
      },
      onAutoPublish: async () => {
        autoPublishCalls++;
      },
    });

    expect(summary.commandsProcessed).toBe(3);
    expect(summary.commandsRejected).toBe(1);
    expect(summary.snapshotPushed).toBe(true);
    expect(summary.autoPublishTriggered).toBe(true);
    expect(autoPublishCalls).toBe(1);
    expect(ackedIds).toEqual([101, 102, 103, 104]);
    expect(addedFriends).toEqual(['https://carol.example']);

    // Verify local SQLite was updated with the mobile post, Now status & new friend
    expect(db.getItems().some((i) => i.title === 'Posted from the train')).toBe(true);
    expect(db.getProfile().now?.text).toBe('Testing Mobile Companion PWA');
    expect(db.getFriends().some((f) => f.siteUrl === 'https://carol.example')).toBe(true);

    // Verify Hub received opaque ciphertext (no plaintext) that the phone can decrypt
    expect(lastSnapshotCiphertext).not.toContain('Hello from Alice');
    const decryptedSnap = decryptMobilePayload<{
      profile: { displayName: string; bio: string; location: string; now: { text: string } | null };
      friends: Array<{ displayName: string; siteUrl: string }>;
      feed: Array<{ title: string; audience: string }>;
    }>(lastSnapshotCiphertext, phoneCreds.bridgeKey);
    expect(decryptedSnap.profile.displayName).toBe('Corey Lines');
    expect(decryptedSnap.profile.bio).toBe('Building sovereign Small Web tools.');
    expect(decryptedSnap.profile.location).toBe('Earth');
    expect(decryptedSnap.profile.now?.text).toBe('Testing Mobile Companion PWA');
    expect(decryptedSnap.friends).toHaveLength(2);
    expect(decryptedSnap.friends.map((f) => f.siteUrl)).toContain('https://alice.example');
    expect(decryptedSnap.friends.map((f) => f.siteUrl)).toContain('https://carol.example');
    expect(decryptedSnap.feed[0]?.title).toBe('Hello from Alice');
    expect(decryptedSnap.feed[0]?.audience).toBe('friends');

    // 4. Revoke device -> local status becomes revoked
    const revoked = await revokeMobileDevice(db, paired.device.deviceId, { fetchImpl: mockFetch });
    expect(revoked).toBe(true);
    expect(db.getPairedMobileDevice(paired.device.deviceId)?.status).toBe('revoked');
  });
});
