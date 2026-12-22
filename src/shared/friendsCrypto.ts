import crypto from 'crypto';
import { normalizeSiteUrl, signDocument, SignatureProof, verifyDocumentSignature } from './schema';

const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const HKDF_INFO_KEY_AGREEMENT = Buffer.from('webring-studio-x25519-key-agreement-v1', 'utf8');

export interface X25519KeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
  publicKeyBase64Url: string;
}

export interface EncryptedRecipientSlot {
  /** Blinded 16-byte HMAC tag derived from ECDH shared secret; never reveals recipient DID. */
  tag: string;
  iv: string;
  authTag: string;
  wrappedKey: string;
}

export interface FriendsFeedEnvelope {
  type: 'webring-friends-feed';
  version: 1;
  did: string;
  siteUrl: string;
  epoch: string;
  issuedAt: string;
  /** Ephemeral 32-byte X25519 public key (base64url). */
  ephemeralPublicKey: string;
  iv: string;
  authTag: string;
  ciphertext: string;
  recipients: EncryptedRecipientSlot[];
  proof?: SignatureProof;
}

export interface FriendsFeedPayload {
  items: unknown[];
}

export interface HandshakeEncryptedBox {
  ephemeralPublicKey: string;
  iv: string;
  authTag: string;
  ciphertext: string;
}

/**
 * Deterministically derives a domain-separated X25519 keyAgreement keypair from a persona's
 * Ed25519 PKCS#8 private key using HKDF-SHA256. Because it is derived from the same Ed25519 seed,
 * 12/24-word recovery phrases and .circlestudio-vault backups recover both signing and encryption keys
 * automatically, and rotating the Ed25519 key also rotates the X25519 key.
 */
export function deriveX25519KeyPairFromEd25519(ed25519PrivateKeyPem: string): X25519KeyPair {
  const edKey = crypto.createPrivateKey(ed25519PrivateKeyPem);
  const pkcs8Der = edKey.export({ format: 'der', type: 'pkcs8' }) as Buffer;
  if (pkcs8Der.length < 32) {
    throw new Error('Invalid Ed25519 private key DER length.');
  }
  const edSeed = pkcs8Der.subarray(pkcs8Der.length - 32);
  const x25519RawPriv = Buffer.from(
    crypto.hkdfSync('sha256', edSeed, Buffer.alloc(0), HKDF_INFO_KEY_AGREEMENT, 32)
  );
  const x25519Pkcs8 = Buffer.concat([X25519_PKCS8_PREFIX, x25519RawPriv]);
  const privKey = crypto.createPrivateKey({ key: x25519Pkcs8, format: 'der', type: 'pkcs8' });
  const pubKey = crypto.createPublicKey(privKey);
  const spkiDer = pubKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const rawPub = spkiDer.subarray(spkiDer.length - 32);
  return {
    publicKeyPem: pubKey.export({ format: 'pem', type: 'spki' }).toString(),
    privateKeyPem: privKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKeyBase64Url: rawPub.toString('base64url'),
  };
}

/** Extracts a raw 32-byte base64url X25519 public key from either PEM or base64url input. */
export function normalizeX25519PublicKey(keyPemOrBase64Url: string): string {
  const trimmed = keyPemOrBase64Url.trim();
  if (!trimmed) throw new Error('Missing X25519 public key.');
  if (trimmed.includes('BEGIN PUBLIC KEY')) {
    const pub = crypto.createPublicKey(trimmed);
    const spki = pub.export({ format: 'der', type: 'spki' }) as Buffer;
    if (spki.length < 32) throw new Error('Invalid X25519 SPKI key.');
    return spki.subarray(spki.length - 32).toString('base64url');
  }
  const raw = Buffer.from(trimmed, 'base64url');
  if (raw.length !== 32) {
    throw new Error('X25519 public key must be 32 bytes.');
  }
  return raw.toString('base64url');
}

function x25519PublicKeyObjectFromBase64Url(base64Url: string): crypto.KeyObject {
  const raw = Buffer.from(normalizeX25519PublicKey(base64Url), 'base64url');
  const spki = Buffer.concat([X25519_SPKI_PREFIX, raw]);
  return crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
}

function deriveWrapKeyAndTag(sharedSecret: Buffer, epoch: string): { wrapKey: Buffer; tag: string } {
  const wrapKey = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      sharedSecret,
      Buffer.from(epoch, 'utf8'),
      Buffer.from('webring-cek-wrap-v1', 'utf8'),
      32
    )
  );
  const tag = crypto
    .createHmac('sha256', sharedSecret)
    .update(`webring-recipient-tag-v1|${epoch}`, 'utf8')
    .digest()
    .subarray(0, 16)
    .toString('base64url');
  return { wrapKey, tag };
}

/**
 * Encrypts a Friends-Only feed payload for a set of mutual friends' X25519 public keys,
 * blinds recipient identities via HMAC tags, pads recipient slots to multiples of 8,
 * and signs the full static envelope with the author's Ed25519 signing key.
 */
export function encryptFriendsFeed(params: {
  did: string;
  siteUrl: string;
  ed25519PrivateKeyPem: string;
  recipientX25519Keys: string[];
  payload: FriendsFeedPayload;
  epoch?: string;
  padBucketSize?: number;
}): FriendsFeedEnvelope {
  const normalizedUrl = normalizeSiteUrl(params.siteUrl);
  const epoch = params.epoch || `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
  const issuedAt = new Date().toISOString();
  const aad = Buffer.from(`${params.did}|${normalizedUrl}|${epoch}`, 'utf8');

  // 1. Fresh random 256-bit Content Encryption Key (CEK)
  const cek = crypto.randomBytes(32);

  // 2. Encrypt payload JSON with AES-256-GCM
  const payloadIv = crypto.randomBytes(12);
  const payloadCipher = crypto.createCipheriv('aes-256-gcm', cek, payloadIv);
  payloadCipher.setAAD(aad);
  const plaintext = Buffer.from(JSON.stringify(params.payload), 'utf8');
  const ciphertext = Buffer.concat([payloadCipher.update(plaintext), payloadCipher.final()]);
  const payloadAuthTag = payloadCipher.getAuthTag();

  // 3. Generate one ephemeral X25519 keypair for this publish epoch
  const epk = crypto.generateKeyPairSync('x25519');
  const epkSpki = epk.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const epkRaw = epkSpki.subarray(epkSpki.length - 32).toString('base64url');

  // 4. Deduplicate and wrap CEK for each mutual friend
  const uniqueKeys = Array.from(
    new Set(
      params.recipientX25519Keys
        .map((k) => {
          try {
            return normalizeX25519PublicKey(k);
          } catch {
            return '';
          }
        })
        .filter(Boolean)
    )
  );

  const slots: EncryptedRecipientSlot[] = uniqueKeys.map((recipientKey) => {
    const recipientPub = x25519PublicKeyObjectFromBase64Url(recipientKey);
    const sharedSecret = crypto.diffieHellman({
      privateKey: epk.privateKey,
      publicKey: recipientPub,
    });
    const { wrapKey, tag } = deriveWrapKeyAndTag(sharedSecret, epoch);
    const wrapIv = crypto.randomBytes(12);
    const wrapCipher = crypto.createCipheriv('aes-256-gcm', wrapKey, wrapIv);
    wrapCipher.setAAD(aad);
    const wrapped = Buffer.concat([wrapCipher.update(cek), wrapCipher.final()]);
    return {
      tag,
      iv: wrapIv.toString('base64url'),
      authTag: wrapCipher.getAuthTag().toString('base64url'),
      wrappedKey: wrapped.toString('base64url'),
    };
  });

  // 5. Pad recipient slots to bucket size (default 8) with random decoys so exact friend count is hidden
  const bucket = Math.max(1, params.padBucketSize ?? 8);
  const targetCount = Math.max(bucket, Math.ceil(slots.length / bucket) * bucket);
  while (slots.length < targetCount) {
    slots.push({
      tag: crypto.randomBytes(16).toString('base64url'),
      iv: crypto.randomBytes(12).toString('base64url'),
      authTag: crypto.randomBytes(16).toString('base64url'),
      wrappedKey: crypto.randomBytes(32).toString('base64url'),
    });
  }

  // Shuffle slots using crypto randomness so real slots aren't clustered at the front
  for (let i = slots.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = slots[i];
    slots[i] = slots[j];
    slots[j] = tmp;
  }

  const unsignedEnvelope: FriendsFeedEnvelope = {
    type: 'webring-friends-feed',
    version: 1,
    did: params.did,
    siteUrl: normalizedUrl,
    epoch,
    issuedAt,
    ephemeralPublicKey: epkRaw,
    iv: payloadIv.toString('base64url'),
    authTag: payloadAuthTag.toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
    recipients: slots,
  };

  return signDocument(
    unsignedEnvelope as unknown as Record<string, unknown>,
    params.did,
    params.ed25519PrivateKeyPem
  ) as unknown as FriendsFeedEnvelope;
}

/**
 * Verifies the Ed25519 signature of a Friends-Only static envelope against the friend's pinned
 * public key FIRST, then unwraps the CEK with the local persona's X25519 private key and decrypts
 * the payload. Returns null if the local persona is not in the recipient list.
 */
export function decryptFriendsFeed(params: {
  envelope: FriendsFeedEnvelope;
  expectedDid: string;
  expectedSiteUrl: string;
  authorPinnedEd25519PublicKeyPem: string;
  recipientX25519PrivateKeyPem: string;
}): FriendsFeedPayload | null {
  const { envelope } = params;
  if (envelope.type !== 'webring-friends-feed' || envelope.version !== 1) {
    throw new Error('Unsupported friends-feed envelope format.');
  }
  const normalizedExpectedUrl = normalizeSiteUrl(params.expectedSiteUrl);
  if (envelope.did !== params.expectedDid || normalizeSiteUrl(envelope.siteUrl) !== normalizedExpectedUrl) {
    throw new Error('Friends-feed envelope identity mismatch.');
  }
  if (
    !verifyDocumentSignature(
      envelope as unknown as Record<string, unknown> & { proof?: SignatureProof },
      params.authorPinnedEd25519PublicKeyPem
    )
  ) {
    throw new Error('Friends-feed envelope Ed25519 signature verification failed.');
  }

  const aad = Buffer.from(`${envelope.did}|${normalizedExpectedUrl}|${envelope.epoch}`, 'utf8');
  const myPriv = crypto.createPrivateKey(params.recipientX25519PrivateKeyPem);
  const epkPub = x25519PublicKeyObjectFromBase64Url(envelope.ephemeralPublicKey);
  const sharedSecret = crypto.diffieHellman({ privateKey: myPriv, publicKey: epkPub });
  const { wrapKey, tag } = deriveWrapKeyAndTag(sharedSecret, envelope.epoch);

  const slot = envelope.recipients.find((r) => r.tag === tag);
  if (!slot) {
    return null;
  }

  // Unwrap CEK
  const unwrapDecipher = crypto.createDecipheriv(
    'aes-256-gcm',
    wrapKey,
    Buffer.from(slot.iv, 'base64url')
  );
  unwrapDecipher.setAAD(aad);
  unwrapDecipher.setAuthTag(Buffer.from(slot.authTag, 'base64url'));
  const cek = Buffer.concat([
    unwrapDecipher.update(Buffer.from(slot.wrappedKey, 'base64url')),
    unwrapDecipher.final(),
  ]);

  // Decrypt payload
  const payloadDecipher = crypto.createDecipheriv(
    'aes-256-gcm',
    cek,
    Buffer.from(envelope.iv, 'base64url')
  );
  payloadDecipher.setAAD(aad);
  payloadDecipher.setAuthTag(Buffer.from(envelope.authTag, 'base64url'));
  const plainBuf = Buffer.concat([
    payloadDecipher.update(Buffer.from(envelope.ciphertext, 'base64url')),
    payloadDecipher.final(),
  ]);
  const parsed = JSON.parse(plainBuf.toString('utf8')) as FriendsFeedPayload;
  if (!parsed || !Array.isArray(parsed.items)) {
    throw new Error('Decrypted friends-feed payload is malformed.');
  }
  return parsed;
}

/**
 * Encrypts a single-recipient handshake payload (intro message, metadata) to the recipient's
 * X25519 public key so an intermediate Webring Hub cannot inspect handshake contents.
 */
export function encryptHandshakeBox(
  plaintextJson: Record<string, unknown>,
  recipientX25519PublicKey: string,
  aadContext: string
): HandshakeEncryptedBox {
  const epk = crypto.generateKeyPairSync('x25519');
  const epkSpki = epk.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const epkRaw = epkSpki.subarray(epkSpki.length - 32).toString('base64url');
  const recipientPub = x25519PublicKeyObjectFromBase64Url(recipientX25519PublicKey);
  const sharedSecret = crypto.diffieHellman({ privateKey: epk.privateKey, publicKey: recipientPub });
  const key = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      sharedSecret,
      Buffer.from(aadContext, 'utf8'),
      Buffer.from('webring-handshake-box-v1', 'utf8'),
      32
    )
  );
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(plaintextJson), 'utf8')),
    cipher.final(),
  ]);
  return {
    ephemeralPublicKey: epkRaw,
    iv: iv.toString('base64url'),
    authTag: cipher.getAuthTag().toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
  };
}

export function decryptHandshakeBox<T = Record<string, unknown>>(
  box: HandshakeEncryptedBox,
  recipientX25519PrivateKeyPem: string,
  aadContext: string
): T {
  const myPriv = crypto.createPrivateKey(recipientX25519PrivateKeyPem);
  const epkPub = x25519PublicKeyObjectFromBase64Url(box.ephemeralPublicKey);
  const sharedSecret = crypto.diffieHellman({ privateKey: myPriv, publicKey: epkPub });
  const key = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      sharedSecret,
      Buffer.from(aadContext, 'utf8'),
      Buffer.from('webring-handshake-box-v1', 'utf8'),
      32
    )
  );
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64url'));
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(Buffer.from(box.authTag, 'base64url'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(box.ciphertext, 'base64url')),
    decipher.final(),
  ]);
  return JSON.parse(plain.toString('utf8')) as T;
}
