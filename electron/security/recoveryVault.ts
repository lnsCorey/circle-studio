import * as crypto from 'crypto';
import * as zlib from 'zlib';

export const VAULT_FORMAT = 'webring-vault-v1';
export const MIN_VAULT_PASSPHRASE_LENGTH = 10;

export interface PortableVaultMeta {
  format: typeof VAULT_FORMAT;
  createdAt: string;
  personaLabel: string;
  displayName: string;
  siteUrl: string;
  did: string;
  publicKeyFingerprint: string;
  includesPublishCredentials: boolean;
}

export interface PortableVaultPayload {
  /** Base64-encoded SQLite database snapshot. */
  dbBase64: string;
  /** Unsealed Ed25519 public key PEM. */
  publicKeyPem: string;
  /** Unsealed Ed25519 private key PEM (re-sealed into the destination OS keychain on restore). */
  privateKeyPem: string;
  /** Optional unsealed publishing credentials (only included when explicitly requested). */
  publishCredentials?: {
    password?: string;
    githubToken?: string;
    sftpKeyPassphrase?: string;
  };
}

interface VaultEnvelope extends PortableVaultMeta {
  kdf: {
    alg: 'scrypt';
    N: number;
    r: number;
    p: number;
    salt: string;
  };
  cipher: {
    alg: 'aes-256-gcm';
    iv: string;
    tag: string;
  };
  payload: string;
}

/**
 * Encrypts a persona's SQLite snapshot + Ed25519 keypair into a portable, passphrase-protected
 * `.circlestudio-vault` JSON envelope (AES-256-GCM + scrypt + gzip).
 * Safe to store in iCloud Drive, Google Drive, OneDrive, or a USB backup.
 */
export function encryptPortableVault(
  meta: Omit<PortableVaultMeta, 'format'>,
  payload: PortableVaultPayload,
  passphrase: string
): string {
  const pass = String(passphrase || '');
  if (pass.length < MIN_VAULT_PASSPHRASE_LENGTH) {
    throw new Error(`Vault passphrase must be at least ${MIN_VAULT_PASSPHRASE_LENGTH} characters.`);
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const N = 16384;
  const r = 8;
  const p = 1;
  const key = crypto.scryptSync(pass, salt, 32, { N, r, p });

  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(VAULT_FORMAT, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope: VaultEnvelope = {
    format: VAULT_FORMAT,
    ...meta,
    kdf: { alg: 'scrypt', N, r, p, salt: salt.toString('base64') },
    cipher: { alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: tag.toString('base64') },
    payload: ciphertext.toString('base64'),
  };
  return JSON.stringify(envelope, null, 2);
}

/**
 * Reads unencrypted header metadata from a `.circlestudio-vault` file without needing the passphrase.
 */
export function inspectPortableVault(rawJson: string): PortableVaultMeta {
  let parsed: Partial<VaultEnvelope>;
  try {
    parsed = JSON.parse(rawJson) as Partial<VaultEnvelope>;
  } catch {
    throw new Error('This file is not a valid Circle Studio Recovery Vault (.circlestudio-vault).');
  }
  if (parsed.format !== VAULT_FORMAT || !parsed.kdf || !parsed.cipher || typeof parsed.payload !== 'string') {
    throw new Error('Unsupported or corrupted Webring Recovery Vault format.');
  }
  return {
    format: VAULT_FORMAT,
    createdAt: String(parsed.createdAt || ''),
    personaLabel: String(parsed.personaLabel || 'Persona'),
    displayName: String(parsed.displayName || ''),
    siteUrl: String(parsed.siteUrl || ''),
    did: String(parsed.did || ''),
    publicKeyFingerprint: String(parsed.publicKeyFingerprint || ''),
    includesPublishCredentials: Boolean(parsed.includesPublishCredentials),
  };
}

/**
 * Decrypts and authenticates a `.circlestudio-vault` envelope with the user's passphrase.
 */
export function decryptPortableVault(
  rawJson: string,
  passphrase: string
): { meta: PortableVaultMeta; payload: PortableVaultPayload } {
  const meta = inspectPortableVault(rawJson);
  const env = JSON.parse(rawJson) as VaultEnvelope;
  if (env.kdf.alg !== 'scrypt' || env.cipher.alg !== 'aes-256-gcm') {
    throw new Error('Unsupported vault encryption algorithm.');
  }
  const pass = String(passphrase || '');
  if (!pass) {
    throw new Error('Enter the vault passphrase to decrypt this backup.');
  }

  const salt = Buffer.from(env.kdf.salt, 'base64');
  const iv = Buffer.from(env.cipher.iv, 'base64');
  const tag = Buffer.from(env.cipher.tag, 'base64');
  const ciphertext = Buffer.from(env.payload, 'base64');

  const key = crypto.scryptSync(pass, salt, 32, {
    N: Math.min(65536, Math.max(1024, Number(env.kdf.N) || 16384)),
    r: Math.min(16, Math.max(1, Number(env.kdf.r) || 8)),
    p: Math.min(4, Math.max(1, Number(env.kdf.p) || 1)),
  });

  let compressed: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(VAULT_FORMAT, 'utf8'));
    decipher.setAuthTag(tag);
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Could not decrypt vault — check that your passphrase is correct and the file is intact.');
  }

  let payload: PortableVaultPayload;
  try {
    const json = zlib.gunzipSync(compressed).toString('utf8');
    payload = JSON.parse(json) as PortableVaultPayload;
  } catch {
    throw new Error('Vault payload was corrupted after decryption.');
  }
  if (
    typeof payload.dbBase64 !== 'string' ||
    !payload.dbBase64 ||
    typeof payload.privateKeyPem !== 'string' ||
    !payload.privateKeyPem.includes('BEGIN PRIVATE KEY') ||
    typeof payload.publicKeyPem !== 'string' ||
    !payload.publicKeyPem.includes('BEGIN PUBLIC KEY')
  ) {
    throw new Error('Vault is missing required database or Ed25519 identity keys.');
  }
  return { meta, payload };
}
