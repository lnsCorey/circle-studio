/**
 * Canonical Trust Taxonomy for Circle Studio (Phase 1 / Epic 3).
 *
 * Explicitly distinguishes mathematically verified Ed25519 TOFU peer content
 * from Webring Hub discovery hints and external honor-system federation bridges
 * (ActivityPub / ATProto).
 */

export type TrustLevel =
  | 'native-verified'
  | 'hub-hint'
  | 'bridge-activitypub'
  | 'bridge-atproto'
  | 'unverified-key-mismatch';

export type TrustBadgeTone = 'emerald' | 'sky' | 'amber' | 'rose';
export type TrustBadgeIcon = 'seal' | 'compass' | 'globe' | 'alert';

export interface TrustBadgeModel {
  level: TrustLevel;
  label: string;
  shortLabel: string;
  tone: TrustBadgeTone;
  icon: TrustBadgeIcon;
  tooltip: string;
  summary: string;
  envelopeTag: string;
}

export interface TrustClassificationInput {
  kind: 'peer' | 'hub' | 'activitypub' | 'bluesky';
  verifiedSignature?: boolean;
  keyChangedWarning?: boolean;
}

export const TRUST_MODELS: Record<TrustLevel, TrustBadgeModel> = {
  'native-verified': {
    level: 'native-verified',
    label: 'Verified Ed25519',
    shortLabel: 'Verified Ed25519',
    tone: 'emerald',
    icon: 'seal',
    tooltip:
      'Cryptographically signed by author with pinned Ed25519 key. Mathematically tamper-evident.',
    summary:
      'Fetched directly from the peer site and verified against your locally pinned did:web Ed25519 public key (TOFU).',
    envelopeTag: 'VERIFIED_ED25519_PEER',
  },
  'hub-hint': {
    level: 'hub-hint',
    label: 'Hub Hint · Unverified',
    shortLabel: 'Hub Hint',
    tone: 'sky',
    icon: 'compass',
    tooltip:
      'Indexed via a Webring Hub directory. Hubs provide discovery hints, not cryptographic ground truth — connect and sync directly to verify.',
    summary:
      'Discovered through a Webring Hub feed or directory. Studio treats Hub listings as unverified hints until you crawl and pin the author directly.',
    envelopeTag: 'UNTRUSTED_PEER_DATA · HUB_HINT',
  },
  'bridge-activitypub': {
    level: 'bridge-activitypub',
    label: 'Bridged · ActivityPub',
    shortLabel: 'ActivityPub Bridge',
    tone: 'amber',
    icon: 'globe',
    tooltip:
      'External Federated Content. Relies on remote server domain trust and voluntary honor system. Deletions and identity not mathematically guaranteed.',
    summary:
      'Ingested from an external ActivityPub (Fediverse) server via your passive mailbox. Relies on remote server attestation rather than local Ed25519 TOFU key pinning.',
    envelopeTag: 'UNTRUSTED_PEER_DATA · BRIDGED_HONOR_SYSTEM · ACTIVITYPUB',
  },
  'bridge-atproto': {
    level: 'bridge-atproto',
    label: 'Bridged · Bluesky',
    shortLabel: 'Bluesky Bridge',
    tone: 'amber',
    icon: 'globe',
    tooltip:
      'External Federated Content. Relies on remote server domain trust and voluntary honor system. Deletions and identity not mathematically guaranteed.',
    summary:
      'Ingested from an external Bluesky / AT Protocol PDS or AppView. Relies on external network attestation rather than local Ed25519 TOFU key pinning.',
    envelopeTag: 'UNTRUSTED_PEER_DATA · BRIDGED_HONOR_SYSTEM · ATPROTO',
  },
  'unverified-key-mismatch': {
    level: 'unverified-key-mismatch',
    label: 'Unverified / Key Alert',
    shortLabel: 'Unverified',
    tone: 'rose',
    icon: 'alert',
    tooltip:
      'Missing or invalid Ed25519 signature, or a pinned key change awaiting your review.',
    summary:
      'This content could not be verified against a pinned Ed25519 key. Review the peer key before trusting claims or endorsements.',
    envelopeTag: 'UNTRUSTED_PEER_DATA · UNVERIFIED_OR_KEY_MISMATCH',
  },
};

/**
 * Classifies a content source into one of the canonical TrustLevel tiers.
 * Key mismatch warnings always take precedence over positive signature flags.
 */
export function classifyTrustLevel(input: TrustClassificationInput): TrustBadgeModel {
  if (input.kind === 'activitypub') {
    return TRUST_MODELS['bridge-activitypub'];
  }
  if (input.kind === 'bluesky') {
    return TRUST_MODELS['bridge-atproto'];
  }
  if (input.keyChangedWarning) {
    return TRUST_MODELS['unverified-key-mismatch'];
  }
  if (input.kind === 'hub') {
    return input.verifiedSignature
      ? TRUST_MODELS['native-verified']
      : TRUST_MODELS['hub-hint'];
  }
  return input.verifiedSignature
    ? TRUST_MODELS['native-verified']
    : TRUST_MODELS['unverified-key-mismatch'];
}

export function getTrustModel(level: TrustLevel): TrustBadgeModel {
  return TRUST_MODELS[level];
}

export function formatUntrustedPeerEnvelope(level: TrustLevel, sourceLabel?: string): string {
  const model = TRUST_MODELS[level];
  const suffix = sourceLabel ? ` (${sourceLabel})` : '';
  return `[${model.envelopeTag}${suffix}]`;
}

export const SYNDICATION_TRUST_DISCLOSURE = {
  title: 'External Bridge Trust Boundary (Voluntary Honor System)',
  shortNotice:
    'Syndicated copies and Delete(Tombstone) requests rely on voluntary remote server compliance — unlike your Ed25519-signed Webring site, remote deletion and identity are not mathematically guaranteed.',
  activitypubNotice:
    'ActivityPub (Fediverse) cross-posts and Delete(Tombstone) activities depend on remote servers honoring your request. External replies are marked as honor-system bridged content, not Ed25519-verified.',
  blueskyNotice:
    'Bluesky (ATProto) cross-posts and deletions are mediated by your PDS and external AppViews/relays. External replies are marked as honor-system bridged content, not Ed25519-verified.',
} as const;
