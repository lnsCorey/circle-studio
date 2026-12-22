import { describe, it, expect, afterEach } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  RECOVERY_WORDLIST,
  deriveEd25519KeyPairFromPhrase,
  generateRecoveryPhrase,
  validateRecoveryPhrase,
} from '../electron/security/seedPhrase';
import {
  decryptPortableVault,
  encryptPortableVault,
  inspectPortableVault,
} from '../electron/security/recoveryVault';
import type { KeyCipher } from '../electron/security/keyVault';
import { StudioDatabase } from '../electron/db/database';
import { verifyKeyRotationChain } from '../src/shared/schema';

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
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase A: Deterministic 12/24-word Ed25519 Seed Phrases', () => {
  it('has at least 512 unique lowercase words in RECOVERY_WORDLIST', () => {
    expect(RECOVERY_WORDLIST.length).toBeGreaterThanOrEqual(512);
    expect(new Set(RECOVERY_WORDLIST).size).toBe(RECOVERY_WORDLIST.length);
  });

  it('generates valid 12- and 24-word phrases and derives identical Ed25519 keys deterministically', () => {
    const p12 = generateRecoveryPhrase(12);
    const p24 = generateRecoveryPhrase(24);
    expect(validateRecoveryPhrase(p12).valid).toBe(true);
    expect(validateRecoveryPhrase(p24).wordCount).toBe(24);

    const k1 = deriveEd25519KeyPairFromPhrase(p12);
    const k2 = deriveEd25519KeyPairFromPhrase(`  ${p12.toUpperCase()}  `);
    expect(k1.publicKeyPem).toBe(k2.publicKeyPem);
    expect(k1.privateKeyPem).toBe(k2.privateKeyPem);
    expect(k1.publicKeyFingerprint).toBe(k2.publicKeyFingerprint);

    // Derived keypair signs and verifies cleanly with Node's Ed25519
    const msg = Buffer.from('sovereign-web-identity');
    const sig = crypto.sign(null, msg, k1.privateKeyPem);
    expect(crypto.verify(null, msg, k1.publicKeyPem, sig)).toBe(true);
  });

  it('rejects malformed or unknown-word phrases', () => {
    expect(validateRecoveryPhrase('only three words').valid).toBe(false);
    expect(
      validateRecoveryPhrase('acorn acorn acorn acorn acorn acorn acorn acorn acorn acorn acorn notawordxyz').valid
    ).toBe(false);
  });

  it('rotates a persona to a seed-backed key with a valid KeyRotationCertificate', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-seed-rot-'));
    tempDirs.push(dir);
    const db = new StudioDatabase(dir, 'persona.sqlite', { keyCipher: makeMockMachineCipher('machine-a') });
    try {
      db.updateProfile({ siteUrl: 'https://alice.example/social', displayName: 'Alice' });
      const oldPub = db.getKeys().publicKeyPem;

      const phrase = generateRecoveryPhrase(12);
      const derived = deriveEd25519KeyPairFromPhrase(phrase);
      const rot = db.rotateSigningKeys({
        publicKeyPem: derived.publicKeyPem,
        privateKeyPem: derived.privateKeyPem,
      });

      expect(rot.publicKeyFingerprint).toBe(derived.publicKeyFingerprint);
      const chainOk = verifyKeyRotationChain({
        did: 'did:web:alice.example:social',
        siteUrl: 'https://alice.example/social',
        pinnedPublicKeyPem: oldPub,
        targetPublicKeyPem: rot.publicKeyPem,
        certificates: db.getKeyRotations(),
      });
      expect(chainOk).toBe(true);
    } finally {
      db.close();
    }
  });
});

describe('Phase A: Portable AES-256-GCM Recovery Vault (.circlestudio-vault)', () => {
  it('encrypts, inspects metadata without passphrase, rejects wrong passphrase/tampering, and restores across machines', async () => {
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-vault-a-'));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-vault-b-'));
    tempDirs.push(dirA, dirB);

    // Machine A creates persona with Machine A's OS keychain cipher
    const cipherA = makeMockMachineCipher('laptop-a-dpapi');
    const dbA = new StudioDatabase(dirA, 'persona.sqlite', { keyCipher: cipherA });
    dbA.updateProfile({ siteUrl: 'https://bob.example', displayName: 'Bob' });
    dbA.createItem({ type: 'post', title: 'Hello Vault', commentary: 'Survives spilled coffee!' });
    const keysA = dbA.getKeys();
    const snapPath = path.join(dirA, 'snap.sqlite');
    dbA.vacuumInto(snapPath);
    const dbBase64 = fs.readFileSync(snapPath).toString('base64');
    dbA.close();

    const envelope = encryptPortableVault(
      {
        createdAt: new Date().toISOString(),
        personaLabel: 'Bob Primary',
        displayName: 'Bob',
        siteUrl: 'https://bob.example',
        did: 'did:web:bob.example',
        publicKeyFingerprint: 'fp-test',
        includesPublishCredentials: false,
      },
      {
        dbBase64,
        publicKeyPem: keysA.publicKeyPem,
        privateKeyPem: keysA.privateKeyPem,
      },
      'correct-horse-battery-staple'
    );

    // Inspect metadata without passphrase
    const meta = inspectPortableVault(envelope);
    expect(meta.displayName).toBe('Bob');
    expect(meta.did).toBe('did:web:bob.example');

    // Wrong passphrase fails authentication
    expect(() => decryptPortableVault(envelope, 'wrong-passphrase-123')).toThrow(/Could not decrypt vault/);

    // Tampered payload fails GCM auth tag
    const tamperedObj = JSON.parse(envelope);
    tamperedObj.payload = Buffer.from('tampered-bytes').toString('base64');
    expect(() => decryptPortableVault(JSON.stringify(tamperedObj), 'correct-horse-battery-staple')).toThrow(
      /Could not decrypt vault/
    );

    // Machine B (different OS keychain cipher!) decrypts vault, restores DB, and re-seals key
    const decrypted = decryptPortableVault(envelope, 'correct-horse-battery-staple');
    const restoredPath = path.join(dirB, 'persona.sqlite');
    fs.writeFileSync(restoredPath, Buffer.from(decrypted.payload.dbBase64, 'base64'));

    const cipherB = makeMockMachineCipher('brand-new-laptop-b-keychain');
    const dbB = new StudioDatabase(dirB, 'persona.sqlite', { keyCipher: cipherB });
    // Before re-sealing, Machine B's cipher cannot decrypt Machine A's sealed key!
    expect(() => dbB.getKeys()).toThrow();

    // After installKeyPair(), Machine B re-seals it under cipherB and owns the exact same identity!
    dbB.installKeyPair(decrypted.payload.publicKeyPem, decrypted.payload.privateKeyPem);
    const keysB = dbB.getKeys();
    expect(keysB.publicKeyPem).toBe(keysA.publicKeyPem);
    expect(keysB.privateKeyPem).toBe(keysA.privateKeyPem);
    expect(dbB.getItems().some((i) => i.title === 'Hello Vault')).toBe(true);
    dbB.close();
  });
});
