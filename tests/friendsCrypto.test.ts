import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decryptFriendsFeed,
  decryptHandshakeBox,
  deriveX25519KeyPairFromEd25519,
  encryptFriendsFeed,
  encryptHandshakeBox,
  FriendsFeedEnvelope,
} from '../src/shared/friendsCrypto';
import { generateIdentityKeyPair, siteUrlToDidWeb } from '../src/shared/schema';
import { StudioDatabase } from '../electron/db/database';

const tempDirs: string[] = [];
const openDbs: StudioDatabase[] = [];

function makeTempDb(): StudioDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-friends-crypto-'));
  tempDirs.push(dir);
  const db = new StudioDatabase(path.join(dir, 'studio.sqlite'));
  openDbs.push(db);
  return db;
}

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows temp cleanup races
    }
  }
});

describe('Friends-Only E2EE Static Envelopes & X25519 Derivation', () => {
  it('deterministically derives domain-separated X25519 keys from Ed25519 keys', () => {
    const edA = generateIdentityKeyPair();
    const edB = generateIdentityKeyPair();
    const xA1 = deriveX25519KeyPairFromEd25519(edA.privateKeyPem);
    const xA2 = deriveX25519KeyPairFromEd25519(edA.privateKeyPem);
    const xB = deriveX25519KeyPairFromEd25519(edB.privateKeyPem);

    expect(xA1.publicKeyBase64Url).toBe(xA2.publicKeyBase64Url);
    expect(xA1.privateKeyPem).toBe(xA2.privateKeyPem);
    expect(xA1.publicKeyBase64Url).not.toBe(xB.publicKeyBase64Url);
  });

  it('encrypts for mutual friends only, blinds recipient DIDs, pads slots, and supports revocation', () => {
    const aliceEd = generateIdentityKeyPair();
    const bobEd = generateIdentityKeyPair();
    const carolEd = generateIdentityKeyPair();
    const eveEd = generateIdentityKeyPair();

    const bobX = deriveX25519KeyPairFromEd25519(bobEd.privateKeyPem);
    const carolX = deriveX25519KeyPairFromEd25519(carolEd.privateKeyPem);
    const eveX = deriveX25519KeyPairFromEd25519(eveEd.privateKeyPem);

    const aliceUrl = 'https://alice.example';
    const aliceDid = siteUrlToDidWeb(aliceUrl);

    const envelope = encryptFriendsFeed({
      did: aliceDid,
      siteUrl: aliceUrl,
      ed25519PrivateKeyPem: aliceEd.privateKeyPem,
      recipientX25519Keys: [bobX.publicKeyBase64Url, carolX.publicKeyBase64Url],
      payload: {
        items: [{ id: 'item-secret', title: 'Friends Only Dinner', commentary: '7pm at my place' }],
      },
    });

    // Padded to multiple of 8 and contains no plaintext friend identifiers
    expect(envelope.recipients.length).toBe(8);
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('bob');
    expect(serialized).not.toContain('carol');
    expect(serialized).not.toContain('Friends Only Dinner');

    // Bob and Carol both decrypt cleanly
    const bobDecrypted = decryptFriendsFeed({
      envelope,
      expectedDid: aliceDid,
      expectedSiteUrl: aliceUrl,
      authorPinnedEd25519PublicKeyPem: aliceEd.publicKeyPem,
      recipientX25519PrivateKeyPem: bobX.privateKeyPem,
    });
    expect(bobDecrypted?.items).toHaveLength(1);
    expect((bobDecrypted?.items[0] as { title: string }).title).toBe('Friends Only Dinner');

    const carolDecrypted = decryptFriendsFeed({
      envelope,
      expectedDid: aliceDid,
      expectedSiteUrl: aliceUrl,
      authorPinnedEd25519PublicKeyPem: aliceEd.publicKeyPem,
      recipientX25519PrivateKeyPem: carolX.privateKeyPem,
    });
    expect(carolDecrypted?.items).toHaveLength(1);

    // Stranger Eve cannot decrypt
    const eveDecrypted = decryptFriendsFeed({
      envelope,
      expectedDid: aliceDid,
      expectedSiteUrl: aliceUrl,
      authorPinnedEd25519PublicKeyPem: aliceEd.publicKeyPem,
      recipientX25519PrivateKeyPem: eveX.privateKeyPem,
    });
    expect(eveDecrypted).toBeNull();

    // Revocation: Alice removes Carol and republishes -> new CEK, Carol gets null, Bob still reads
    const revokedEnvelope = encryptFriendsFeed({
      did: aliceDid,
      siteUrl: aliceUrl,
      ed25519PrivateKeyPem: aliceEd.privateKeyPem,
      recipientX25519Keys: [bobX.publicKeyBase64Url],
      payload: {
        items: [{ id: 'item-post-revoke', title: 'After Revocation' }],
      },
    });
    expect(
      decryptFriendsFeed({
        envelope: revokedEnvelope,
        expectedDid: aliceDid,
        expectedSiteUrl: aliceUrl,
        authorPinnedEd25519PublicKeyPem: aliceEd.publicKeyPem,
        recipientX25519PrivateKeyPem: carolX.privateKeyPem,
      })
    ).toBeNull();
    expect(
      decryptFriendsFeed({
        envelope: revokedEnvelope,
        expectedDid: aliceDid,
        expectedSiteUrl: aliceUrl,
        authorPinnedEd25519PublicKeyPem: aliceEd.publicKeyPem,
        recipientX25519PrivateKeyPem: bobX.privateKeyPem,
      })?.items
    ).toHaveLength(1);
  });

  it('rejects tampered ciphertext, spoofed identity, and forged Ed25519 signatures', () => {
    const aliceEd = generateIdentityKeyPair();
    const malloryEd = generateIdentityKeyPair();
    const bobEd = generateIdentityKeyPair();
    const bobX = deriveX25519KeyPairFromEd25519(bobEd.privateKeyPem);
    const aliceUrl = 'https://alice.example';
    const aliceDid = siteUrlToDidWeb(aliceUrl);

    const envelope = encryptFriendsFeed({
      did: aliceDid,
      siteUrl: aliceUrl,
      ed25519PrivateKeyPem: aliceEd.privateKeyPem,
      recipientX25519Keys: [bobX.publicKeyBase64Url],
      payload: { items: [{ id: '1', title: 'Private' }] },
    });

    // Forged pinned key
    expect(() =>
      decryptFriendsFeed({
        envelope,
        expectedDid: aliceDid,
        expectedSiteUrl: aliceUrl,
        authorPinnedEd25519PublicKeyPem: malloryEd.publicKeyPem,
        recipientX25519PrivateKeyPem: bobX.privateKeyPem,
      })
    ).toThrow(/signature verification failed/i);

    // Tampered ciphertext
    const tampered: FriendsFeedEnvelope = {
      ...envelope,
      ciphertext: envelope.ciphertext.slice(0, -2) + (envelope.ciphertext.endsWith('AA') ? 'BB' : 'AA'),
    };
    expect(() =>
      decryptFriendsFeed({
        envelope: tampered,
        expectedDid: aliceDid,
        expectedSiteUrl: aliceUrl,
        authorPinnedEd25519PublicKeyPem: aliceEd.publicKeyPem,
        recipientX25519PrivateKeyPem: bobX.privateKeyPem,
      })
    ).toThrow();

    // Spoofed expectedDid
    expect(() =>
      decryptFriendsFeed({
        envelope,
        expectedDid: 'did:web:evil.example',
        expectedSiteUrl: aliceUrl,
        authorPinnedEd25519PublicKeyPem: aliceEd.publicKeyPem,
        recipientX25519PrivateKeyPem: bobX.privateKeyPem,
      })
    ).toThrow(/identity mismatch/i);
  });

  it('encrypts and decrypts single-recipient handshake boxes with AAD binding', () => {
    const bobEd = generateIdentityKeyPair();
    const bobX = deriveX25519KeyPairFromEd25519(bobEd.privateKeyPem);
    const box = encryptHandshakeBox({ note: 'Hey Bob, lets connect!' }, bobX.publicKeyBase64Url, 'did:web:alice|did:web:bob');
    const out = decryptHandshakeBox<{ note: string }>(box, bobX.privateKeyPem, 'did:web:alice|did:web:bob');
    expect(out.note).toBe('Hey Bob, lets connect!');
    expect(() => decryptHandshakeBox(box, bobX.privateKeyPem, 'did:web:wrong|did:web:bob')).toThrow();
  });

  it('excludes Friends-Only posts from public items.json and encrypts them only for mutual friends in StudioDatabase', () => {
    const aliceDb = makeTempDb();
    aliceDb.updateProfile({ siteUrl: 'https://alice.example', displayName: 'Alice' });
    const bobEd = generateIdentityKeyPair();
    const bobX = deriveX25519KeyPairFromEd25519(bobEd.privateKeyPem);
    const followerEd = generateIdentityKeyPair();
    const followerX = deriveX25519KeyPairFromEd25519(followerEd.privateKeyPem);

    // Bob is a mutual friend; Stranger is only one-way following
    aliceDb.addOrUpdateFriend({
      siteUrl: 'https://bob.example',
      displayName: 'Bob',
      connectionState: 'friend',
      x25519PublicKey: bobX.publicKeyBase64Url,
    });
    aliceDb.addOrUpdateFriend({
      siteUrl: 'https://follower.example',
      displayName: 'Follower',
      connectionState: 'following',
      x25519PublicKey: followerX.publicKeyBase64Url,
    });

    aliceDb.createItem({ type: 'post', audience: 'public', title: 'Public Hello', commentary: 'Open to the world' });
    aliceDb.createItem({ type: 'post', audience: 'friends', title: 'Secret Note', commentary: 'Mutual friends only' });

    const bundle = aliceDb.buildSignedSiteBundle();
    // DID document publishes X25519 keyAgreement
    expect(bundle.didDocument.keyAgreement?.[0]?.publicKeyBase64Url).toBeTruthy();
    // Public items.json has ONLY the public post
    expect(bundle.items.items.map((i) => i.title)).toEqual(['Public Hello']);
    expect(JSON.stringify(bundle.items)).not.toContain('Secret Note');
    // Manifest advertises encrypted friendsFeed
    expect(bundle.manifest.endpoints.friendsFeed).toBe('/api/friends-feed.enc.json');
    expect(bundle.friendsFeed).toBeTruthy();

    const aliceKeys = aliceDb.getKeys();
    const bobRead = decryptFriendsFeed({
      envelope: bundle.friendsFeed as unknown as FriendsFeedEnvelope,
      expectedDid: bundle.didDocument.id,
      expectedSiteUrl: 'https://alice.example',
      authorPinnedEd25519PublicKeyPem: aliceKeys.publicKeyPem,
      recipientX25519PrivateKeyPem: bobX.privateKeyPem,
    });
    expect(bobRead?.items).toHaveLength(1);
    expect((bobRead?.items[0] as { title: string }).title).toBe('Secret Note');

    // One-way follower cannot decrypt Friends-Only feed
    const followerRead = decryptFriendsFeed({
      envelope: bundle.friendsFeed as unknown as FriendsFeedEnvelope,
      expectedDid: bundle.didDocument.id,
      expectedSiteUrl: 'https://alice.example',
      authorPinnedEd25519PublicKeyPem: aliceKeys.publicKeyPem,
      recipientX25519PrivateKeyPem: followerX.privateKeyPem,
    });
    expect(followerRead).toBeNull();
  });
});
