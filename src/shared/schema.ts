import { z } from 'zod';

// Lazy loader for Node crypto so browser bundles don't warn on static import
function getNodeCrypto(): typeof import('crypto') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('crypto');
}

// ============================================================================
// 1. Standardized Webring & Federated Profile JSON Schemas (v1.0)
// ============================================================================

export const WEBRING_SCHEMA_VERSION = '1.0.0';

/**
 * Cryptographic authorship proof attached to published JSON documents.
 * Uses Ed25519 keys exposed in /.well-known/did.json
 */
export const SignatureProofSchema = z.object({
  type: z.literal('Ed25519Signature2020'),
  created: z.string(),
  verificationMethod: z.string(), // e.g., did:web:example.com#key-1
  signatureValue: z.string(),     // base64url encoded signature of canonical payload
});
export type SignatureProof = z.infer<typeof SignatureProofSchema>;

/**
 * Signed statement where a persona's previous Ed25519 private key endorses its replacement
 * public key, allowing peers who pinned the old key via TOFU to verify a planned key rotation.
 */
export const KeyRotationCertificateSchema = z.object({
  type: z.literal('webring-key-rotation').default('webring-key-rotation'),
  did: z.string(),
  siteUrl: z.string(),
  oldPublicKeyPem: z.string(),
  newPublicKeyPem: z.string(),
  rotatedAt: z.string(),
  proof: SignatureProofSchema,
});
export type KeyRotationCertificate = z.infer<typeof KeyRotationCertificateSchema>;

/**
 * M-of-N Social Recovery Guardian entry (a trusted friend whose Ed25519 key can co-sign recovery).
 */
export const RecoveryGuardianSchema = z.object({
  did: z.string(),
  siteUrl: z.string(),
  displayName: z.string().optional(),
  publicKeyPem: z.string(),
  publicKeyFingerprint: z.string(),
});
export type RecoveryGuardian = z.infer<typeof RecoveryGuardianSchema>;

/**
 * Owner-signed Social Recovery Policy published in /.well-known/did.json and /api/manifest.json.
 * Signed by the owner's current Ed25519 key so peers/hubs can verify which guardians were authorized
 * before the key was lost.
 */
export const SocialRecoveryPolicySchema = z.object({
  type: z.literal('webring-social-recovery-policy').default('webring-social-recovery-policy'),
  did: z.string(),
  siteUrl: z.string(),
  threshold: z.number().int().min(1).max(20),
  guardians: z.array(RecoveryGuardianSchema).min(1).max(20),
  updatedAt: z.string(),
  proof: SignatureProofSchema,
});
export type SocialRecoveryPolicy = z.infer<typeof SocialRecoveryPolicySchema>;

export const GuardianCoSignatureSchema = z.object({
  guardianDid: z.string(),
  guardianSiteUrl: z.string(),
  guardianPublicKeyPem: z.string(),
  signedAt: z.string(),
  proof: SignatureProofSchema,
});
export type GuardianCoSignature = z.infer<typeof GuardianCoSignatureSchema>;

export const SocialRecoveryRequestSchema = z.object({
  type: z.literal('webring-social-recovery').default('webring-social-recovery'),
  did: z.string(),
  siteUrl: z.string(),
  oldPublicKeyPem: z.string(),
  newPublicKeyPem: z.string(),
  requestedAt: z.string(),
});
export type SocialRecoveryRequest = z.infer<typeof SocialRecoveryRequestSchema>;

/**
 * M-of-N Social Recovery Certificate: replaces a lost Ed25519 key when >= policy.threshold
 * distinct guardians from the old-key-signed `policy` co-sign the recovery request.
 */
export const SocialRecoveryCertificateSchema = SocialRecoveryRequestSchema.extend({
  policy: SocialRecoveryPolicySchema,
  signatures: z.array(GuardianCoSignatureSchema).min(1).max(20),
});
export type SocialRecoveryCertificate = z.infer<typeof SocialRecoveryCertificateSchema>;

export const KeyRotationEntrySchema = z.union([
  KeyRotationCertificateSchema,
  SocialRecoveryCertificateSchema,
]);
export type KeyRotationEntry = z.infer<typeof KeyRotationEntrySchema>;

/**
 * W3C / ATProto compatible did:web Document (/.well-known/did.json)
 */
export const DidDocumentSchema = z.object({
  '@context': z.array(z.string()),
  id: z.string(), // did:web:domain.com
  alsoKnownAs: z.array(z.string()).optional(),
  verificationMethod: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      controller: z.string(),
      publicKeyMultibase: z.string().optional(),
      publicKeyPem: z.string().optional(),
    })
  ),
  keyAgreement: z
    .array(
      z.object({
        id: z.string(),
        type: z.string(),
        controller: z.string(),
        publicKeyMultibase: z.string().optional(),
        publicKeyPem: z.string().optional(),
        publicKeyBase64Url: z.string().optional(),
      })
    )
    .optional()
    .catch(undefined),
  service: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      serviceEndpoint: z.string(),
    })
  ),
  recoveryPolicy: SocialRecoveryPolicySchema.optional().catch(undefined),
  keyRotations: z.array(KeyRotationEntrySchema).optional().catch(undefined),
});
export type DidDocument = z.infer<typeof DidDocumentSchema>;

/**
 * Site Manifest (/api/manifest.json)
 * Entrypoint for crawlers and other Electron Studio clients.
 */
export const WebringManifestSchema = z.object({
  schemaVersion: z.string().default(WEBRING_SCHEMA_VERSION),
  siteUrl: z.string(),
  did: z.string(),
  updatedAt: z.string(),
  endpoints: z.object({
    did: z.string().default('/.well-known/did.json'),
    profile: z.string().default('/api/profile.json'),
    albums: z.string().default('/api/albums.json'),
    items: z.string().default('/api/items.json'),
    connections: z.string().default('/api/connections.json'),
    friendsFeed: z.string().optional(),
  }),
  stats: z.object({
    albumCount: z.number(),
    photoCount: z.number(),
    itemCount: z.number(),
    friendCount: z.number(),
    webringCount: z.number(),
  }),
  /**
   * Fingerprint of each published document, keyed like `endpoints` (see `documentFingerprint`).
   * The manifest changes whenever one of them does, so a reader whose copy of the manifest is
   * current can skip the site, and otherwise fetch only the documents whose fingerprint changed.
   */
  documents: z.record(z.string(), z.object({ sha256: z.string() })).optional().catch(undefined),
  recoveryPolicy: SocialRecoveryPolicySchema.optional().catch(undefined),
  keyRotations: z.array(KeyRotationEntrySchema).optional().catch(undefined),
  proof: SignatureProofSchema.optional(),
});
export type WebringManifest = z.infer<typeof WebringManifestSchema>;
export type ManifestDocumentKey = keyof WebringManifest['endpoints'];

/**
 * Theme options for the standalone Profile Website
 */
export const ProfileThemeSchema = z.enum([
  'neo-webring',     // Classic indie web meets crisp modern cards
  'minimal-zine',    // Editorial serif typography & clean whitespace
  'cyber-terminal',  // High-contrast dark neon retro terminal
  'cozy-scrapbook',  // Warm paper tones & polaroid photo frames
  // Social-style templates: each also rearranges the page (see electron/services/siteTemplates.ts)
  'facepace',        // Cover photo, intro sidebar and a feed of post cards
  'tweetdeck',       // Old-school sky blue, every block in its own column
  'xtraspecial',     // Black timeline between a navigation rail and a widgets rail
  'instapick',       // Stats header, album highlights and a square photo grid
  'tiktalk',         // Dark vertical reel of tall media cards
]);
export type ProfileTheme = z.infer<typeof ProfileThemeSchema>;

/** Display names for every theme, used by Studio and the MCP tools. */
export const THEME_LABELS: Record<ProfileTheme, string> = {
  'neo-webring': 'Neo-Webring',
  'minimal-zine': 'Minimal Zine',
  'cyber-terminal': 'Cyber Terminal',
  'cozy-scrapbook': 'Cozy Scrapbook',
  facepace: 'Facepace',
  tweetdeck: 'Tweetdeck',
  xtraspecial: 'XtraSpecial',
  instapick: 'Instapick',
  tiktalk: 'Tik Talk',
};

/**
 * Profile Document (/api/profile.json)
 */
export const CommentConfigSchema = z.object({
  provider: z.enum(['none', 'giscus', 'utterances', 'webring-hub']).default('none'),
  giscusRepo: z.string().optional(),
  giscusRepoId: z.string().optional(),
  giscusCategory: z.string().optional(),
  giscusCategoryId: z.string().optional(),
  hubUrl: z.string().optional(),
});
export type CommentConfig = z.infer<typeof CommentConfigSchema>;

/**
 * Optional Profile Add-On 1: Google Analytics (GA4)
 */
export const AnalyticsAddonSchema = z.object({
  enabled: z.boolean().default(false),
  measurementId: z.string().default(''), // e.g., G-XXXXXXXXXX
  respectDoNotTrack: z.boolean().default(true),
  anonymizeIp: z.boolean().default(true),
  trackRingInteractions: z.boolean().default(true),
});
export type AnalyticsAddon = z.infer<typeof AnalyticsAddonSchema>;

/**
 * Optional Profile Add-On 2: Google AdSense / Ads Monetization
 */
export const AdsAddonSchema = z.object({
  enabled: z.boolean().default(false),
  publisherId: z.string().default(''), // e.g., ca-pub-1234567890123456
  enableAutoAds: z.boolean().default(true),
  generateAdsTxt: z.boolean().default(true),
  headerSlotId: z.string().default(''),
  inFeedSlotId: z.string().default(''),
  footerSlotId: z.string().default(''),
});
export type AdsAddon = z.infer<typeof AdsAddonSchema>;

export function isValidGa4MeasurementId(rawId?: string): boolean {
  if (!rawId) return false;
  return /^G-[A-Z0-9]{4,20}$/i.test(rawId.trim());
}

export function normalizeAdSensePublisherId(rawId?: string): string {
  if (!rawId) return '';
  const trimmed = rawId.trim();
  if (/^ca-pub-\d{10,20}$/i.test(trimmed)) return trimmed.toLowerCase();
  if (/^pub-\d{10,20}$/i.test(trimmed)) return `ca-${trimmed.toLowerCase()}`;
  return '';
}

export function isValidAdSlotId(rawSlotId?: string): boolean {
  if (!rawSlotId) return false;
  return /^\d{5,20}$/.test(rawSlotId.trim());
}

export const PageStructureSchema = z.enum(['single', 'two-equal', 'sidebar-right', 'sidebar-left']);
export type PageStructure = z.infer<typeof PageStructureSchema>;

export const LayoutRegionSchema = z.enum(['main', 'aside']);
export type LayoutRegion = z.infer<typeof LayoutRegionSchema>;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const OptionalHexColor = z.string().regex(HEX_COLOR_RE).optional().catch(undefined);

/**
 * Look & feel options layered over the theme palette. Every field is optional and invalid values
 * are simply dropped (a friend's odd profile never fails to parse); missing means "as the theme".
 */
export const AppearanceSchema = z
  .object({
    // Color palette tokens (strictly validated #RRGGBB hex)
    accent: OptionalHexColor,
    pageBg: OptionalHexColor,
    pageBgSecondary: OptionalHexColor,
    surfaceBg: OptionalHexColor,
    headerBg: OptionalHexColor,
    textColor: OptionalHexColor,
    mutedTextColor: OptionalHexColor,
    borderColor: OptionalHexColor,
    linkColor: OptionalHexColor,
    // Typography & spacing
    font: z.enum(['theme', 'sans', 'serif', 'rounded', 'mono']).optional().catch(undefined),
    headingFont: z.enum(['inherit', 'sans', 'serif', 'rounded', 'mono']).optional().catch(undefined),
    fontSize: z.enum(['compact', 'default', 'comfortable']).optional().catch(undefined),
    density: z.enum(['compact', 'balanced', 'spacious']).optional().catch(undefined),
    // Frames, surfaces & media chrome
    corners: z.enum(['sharp', 'rounded', 'soft']).optional().catch(undefined),
    borderWidth: z.enum(['none', 'thin', 'medium', 'thick']).optional().catch(undefined),
    shadow: z.enum(['none', 'subtle', 'elevated']).optional().catch(undefined),
    surface: z.enum(['card', 'flat']).optional().catch(undefined),
    bannerHeight: z.enum(['short', 'medium', 'tall']).optional().catch(undefined),
    avatarShape: z.enum(['rounded', 'circle']).optional().catch(undefined),
    background: z.enum(['theme', 'gradient', 'banner-blur']).optional().catch(undefined),
    /** Lightbox, post view and sortable tables on the published page; missing means on. */
    interactions: z.enum(['on', 'off']).optional().catch(undefined),
    /** Responsive base column structure for classic themes; missing means single column. */
    pageStructure: PageStructureSchema.optional().catch(undefined),
    /** Optional display name of the active visual preset (informational only). */
    themeName: z.string().max(80).optional().catch(undefined),
  })
  .catch({});
export type Appearance = z.infer<typeof AppearanceSchema>;

/**
 * Strictly visual subset of Appearance exported inside portable `.webring-theme.json` files.
 * Excludes structural layout, banner height, avatar shape, and personal content so teams keep
 * their own branding in the header while sharing an identical visual style.
 */
export const VisualAppearanceSchema = z.object({
  accent: OptionalHexColor,
  pageBg: OptionalHexColor,
  pageBgSecondary: OptionalHexColor,
  surfaceBg: OptionalHexColor,
  headerBg: OptionalHexColor,
  textColor: OptionalHexColor,
  mutedTextColor: OptionalHexColor,
  borderColor: OptionalHexColor,
  linkColor: OptionalHexColor,
  font: z.enum(['theme', 'sans', 'serif', 'rounded', 'mono']).optional().catch(undefined),
  headingFont: z.enum(['inherit', 'sans', 'serif', 'rounded', 'mono']).optional().catch(undefined),
  fontSize: z.enum(['compact', 'default', 'comfortable']).optional().catch(undefined),
  density: z.enum(['compact', 'balanced', 'spacious']).optional().catch(undefined),
  corners: z.enum(['sharp', 'rounded', 'soft']).optional().catch(undefined),
  borderWidth: z.enum(['none', 'thin', 'medium', 'thick']).optional().catch(undefined),
  shadow: z.enum(['none', 'subtle', 'elevated']).optional().catch(undefined),
  surface: z.enum(['card', 'flat']).optional().catch(undefined),
  background: z.enum(['theme', 'gradient', 'banner-blur']).optional().catch(undefined),
});
export type VisualAppearance = z.infer<typeof VisualAppearanceSchema>;

export const SITE_THEME_PACKAGE_FORMAT = 'webring-site-theme' as const;
export const SITE_THEME_PACKAGE_VERSION = '1.0' as const;

export const SiteThemePackageSchema = z.object({
  format: z.literal(SITE_THEME_PACKAGE_FORMAT),
  schemaVersion: z.string().default(SITE_THEME_PACKAGE_VERSION),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).default(''),
  author: z.string().trim().max(80).default(''),
  createdAt: z.string().optional(),
  appearance: VisualAppearanceSchema,
});
export type SiteThemePackage = z.infer<typeof SiteThemePackageSchema>;

export interface SavedSiteTheme {
  id: string;
  name: string;
  description: string;
  author?: string;
  category: 'curated' | 'classic' | 'social' | 'custom';
  /** Optional legacy baseTheme associated with classic/social built-in skins. */
  recommendedShellTheme?: ProfileTheme;
  createdAt?: string;
  appearance: VisualAppearance;
}

const LinkEntrySchema = z.object({ label: z.string().max(80), url: z.string().max(2048) });
const blockBase = {
  id: z.string().min(1).max(64),
  title: z.string().max(120).optional(),
  visible: z.boolean().default(true),
  /** Optional target column for multi-column base structures; unknown values drop safely. */
  region: LayoutRegionSchema.optional().catch(undefined),
};
export const ITEM_BLOCK_KINDS = ['post', 'like', 'share', 'recommendation', 'comment'] as const;

/** Content blocks that make up the page below the fixed profile header. */
export const LayoutBlockSchema = z.discriminatedUnion('type', [
  z.object({
    ...blockBase,
    type: z.literal('albums'),
    options: z
      .object({
        albumIds: z.array(z.string()).max(200).optional(),
        style: z.enum(['grid', 'carousel']).default('grid'),
      })
      .default({ style: 'grid' }),
  }),
  z.object({
    ...blockBase,
    type: z.literal('items'),
    options: z
      .object({
        kinds: z.array(z.enum(ITEM_BLOCK_KINDS)).min(1).default([...ITEM_BLOCK_KINDS]),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .default({ kinds: [...ITEM_BLOCK_KINDS] }),
  }),
  z.object({ ...blockBase, type: z.literal('friends'), options: z.object({}).default({}) }),
  z.object({
    ...blockBase,
    type: z.literal('text'),
    options: z.object({ markdown: z.string().max(10000).default('') }).default({ markdown: '' }),
  }),
  z.object({
    ...blockBase,
    type: z.literal('image'),
    options: z.object({
      url: z.string().max(2048),
      alt: z.string().max(300).default(''),
      caption: z.string().max(300).default(''),
      link: z.string().max(2048).optional(),
    }),
  }),
  z.object({
    ...blockBase,
    type: z.literal('links'),
    options: z.object({ links: z.array(LinkEntrySchema).max(30).default([]) }).default({ links: [] }),
  }),
  z.object({
    ...blockBase,
    type: z.literal('featured'),
    options: z.object({ canonicalUrl: z.string().max(2048) }),
  }),
  z.object({
    ...blockBase,
    type: z.literal('contact'),
    options: z.object({ entries: z.array(LinkEntrySchema).max(20).default([]) }).default({ entries: [] }),
  }),
  z.object({ ...blockBase, type: z.literal('guestbook'), options: z.object({}).default({}) }),
  // Webrings this site is in, linking to each ring's page
  z.object({ ...blockBase, type: z.literal('rings'), options: z.object({}).default({}) }),
]);
export type LayoutBlock = z.infer<typeof LayoutBlockSchema>;
export type LayoutBlockType = LayoutBlock['type'];
export const MAX_LAYOUT_BLOCKS = 40;

/** The page as it looked before layouts existed: albums, everything shared, friends, guestbook. */
export const DEFAULT_LAYOUT: LayoutBlock[] = [
  { id: 'default-albums', type: 'albums', visible: true, options: { style: 'grid' } },
  { id: 'default-items', type: 'items', visible: true, options: { kinds: [...ITEM_BLOCK_KINDS] } },
  { id: 'default-friends', type: 'friends', visible: true, options: {} },
  { id: 'default-guestbook', type: 'guestbook', visible: true, options: {} },
];

/**
 * Keeps the valid blocks of a layout and drops anything unknown or malformed (e.g. a block type
 * from a newer version), so one bad block never breaks the page or the profile.
 */
export function parseLayout(raw: unknown): LayoutBlock[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const blocks: LayoutBlock[] = [];
  for (const candidate of raw) {
    const parsed = LayoutBlockSchema.safeParse(candidate);
    if (parsed.success && !seen.has(parsed.data.id)) {
      seen.add(parsed.data.id);
      blocks.push(parsed.data);
    }
    if (blocks.length >= MAX_LAYOUT_BLOCKS) break;
  }
  return blocks;
}

/** Optional short "Now" status on a profile (<=140 chars), shown on the site and hub Now wall. */
export const ProfileNowSchema = z.object({
  text: z.string().min(1).max(140),
  updatedAt: z.string(),
});
export type ProfileNow = z.infer<typeof ProfileNowSchema>;

export const ProfileDocumentSchema = z.object({
  schemaVersion: z.string().default(WEBRING_SCHEMA_VERSION),
  did: z.string(),
  siteUrl: z.string(),
  handle: z.string(),
  displayName: z.string(),
  tagline: z.string().default(''),
  bio: z.string().default(''),
  location: z.string().default(''),
  avatarUrl: z.string().default(''),
  bannerUrl: z.string().default(''),
  /** Optional mobile-specific banner image (shown on screens <= 640px via <picture>). */
  mobileBannerUrl: z.string().default(''),
  interests: z.array(z.string()).default([]),
  now: ProfileNowSchema.optional().catch(undefined),
  customLinks: z
    .array(
      z.object({
        label: z.string(),
        url: z.string(),
      })
    )
    .default([]),
  // An unknown theme (e.g. from a newer version) falls back instead of rejecting the profile
  theme: ProfileThemeSchema.default('neo-webring').catch('neo-webring'),
  appearance: AppearanceSchema.optional(),
  layout: z.array(z.unknown()).transform(parseLayout).optional().catch(undefined),
  atprotoHandle: z.string().optional(),
  /** Optional secondary mirror URLs (e.g. fallback Community Relay) signed by the same Ed25519 key. */
  mirrorUrls: z.array(z.string()).max(3).optional(),
  /** Optional indicator that this persona is managed by an AI agent (content is agent-generated). */
  isAgent: z.boolean().optional(),
  commentConfig: CommentConfigSchema.optional(),
  analyticsAddon: AnalyticsAddonSchema.optional(),
  adsAddon: AdsAddonSchema.optional(),
  updatedAt: z.string(),
  proof: SignatureProofSchema.optional(),
});
export type ProfileDocument = z.infer<typeof ProfileDocumentSchema>;

/**
 * Photo & Album Schemas (/api/albums.json)
 */
export const PhotoItemSchema = z.object({
  id: z.string(),
  canonicalUrl: z.string(), // e.g., https://alice.example/api/albums.json#photo-123
  url: z.string(),          // Relative or absolute image URL
  thumbUrl: z.string(),
  caption: z.string().default(''),
  altText: z.string().default(''),
  tags: z.array(z.string()).default([]),
  width: z.number().optional(),
  height: z.number().optional(),
  takenAt: z.string().optional(),
  createdAt: z.string(),
  // Media Library photos: exact published files (content-addressed), so changes are detectable
  sha256: z.string().optional(),
  bytes: z.number().optional(),
  mimeType: z.string().optional(),
  thumbSha256: z.string().optional(),
  thumbBytes: z.number().optional(),
  thumbWidth: z.number().optional(),
  thumbHeight: z.number().optional(),
});
export type PhotoItem = z.infer<typeof PhotoItemSchema>;

export const AlbumItemSchema = z.object({
  id: z.string(),
  canonicalUrl: z.string(), // e.g., https://alice.example/api/albums.json#album-123
  title: z.string(),
  description: z.string().default(''),
  coverUrl: z.string().default(''),
  tags: z.array(z.string()).default([]),
  photos: z.array(PhotoItemSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Relative URL of the album's signed manifest (media/albums/<id>/manifest.json). */
  manifestUrl: z.string().optional(),
  /** Stable page address segment, set once when the album is created. */
  slug: z.string().optional(),
  /** Relative URL of the album's page (albums/<slug>/). */
  pageUrl: z.string().optional(),
  /** Whether the album appears in the feed. Missing or not a boolean means posted. */
  postToFeed: z.boolean().optional().catch(undefined),
  /** How the Photos section shows the album. Missing or unknown means card. */
  display: z.enum(['card', 'expanded']).optional().catch(undefined),
});
export type AlbumItem = z.infer<typeof AlbumItemSchema>;

const AlbumManifestFileSchema = z.object({
  url: z.string(),
  sha256: z.string().optional(),
  bytes: z.number().optional(),
  mimeType: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
});

/**
 * A signed description of one album and every file in it, published next to the photos at
 * media/albums/<albumId>/manifest.json. Hashes let anyone check the files they download, and a
 * new updatedAt plus changed or missing entries tell readers what was replaced or removed.
 */
export const AlbumManifestSchema = z.object({
  schemaVersion: z.string().default(WEBRING_SCHEMA_VERSION),
  type: z.literal('webring-album-manifest'),
  siteUrl: z.string(),
  did: z.string(),
  updatedAt: z.string(),
  album: z.object({
    id: z.string(),
    canonicalUrl: z.string(),
    title: z.string(),
    description: z.string().default(''),
    coverUrl: z.string().default(''),
    tags: z.array(z.string()).default([]),
    createdAt: z.string(),
  }),
  photos: z.array(
    z.object({
      id: z.string(),
      canonicalUrl: z.string(),
      caption: z.string().default(''),
      altText: z.string().default(''),
      tags: z.array(z.string()).default([]),
      takenAt: z.string().optional(),
      createdAt: z.string(),
      image: AlbumManifestFileSchema,
      thumbnail: AlbumManifestFileSchema,
    })
  ),
  proof: SignatureProofSchema.optional(),
});
export type AlbumManifest = z.infer<typeof AlbumManifestSchema>;

export const AlbumsDocumentSchema = z.object({
  schemaVersion: z.string().default(WEBRING_SCHEMA_VERSION),
  siteUrl: z.string(),
  did: z.string(),
  updatedAt: z.string(),
  albums: z.array(AlbumItemSchema),
  proof: SignatureProofSchema.optional(),
});
export type AlbumsDocument = z.infer<typeof AlbumsDocumentSchema>;

/**
 * Shared Items & "Things I Like" Schema (/api/items.json)
 * Every item has a canonicalUrl on the author's site AND indexes a targetUrl
 * so peers can discover shares/likes of their content or external web pages.
 */
export const SharedItemTypeSchema = z.enum([
  'post',
  'like',
  'share',
  'recommendation',
  'comment',
]);
export type SharedItemType = z.infer<typeof SharedItemTypeSchema>;

/** ISO-8601 date and time with a time zone (Z or ±HH:MM), as events need an unambiguous instant. */
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/i;
const isoWithZone = z
  .string()
  .regex(ISO_WITH_ZONE, 'Use an ISO date and time with a time zone, e.g. 2026-12-05T18:00:00-04:00')
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Not a valid date and time');

/**
 * Optional event details on a `post`. Readers that don't know the field keep seeing a post, so
 * adding events doesn't break older Studios or other readers (Webring Hubs list them as events).
 */
export const ItemEventSchema = z
  .object({
    startsAt: isoWithZone,
    endsAt: isoWithZone.optional(),
    allDay: z.boolean().optional(),
    location: z.string().max(200).optional(),
    url: z.string().max(500).regex(/^https?:\/\//i, 'The event link must start with http:// or https://').optional(),
  })
  .refine((e) => !e.endsAt || Date.parse(e.endsAt) >= Date.parse(e.startsAt), {
    message: 'The event must end after it starts',
    path: ['endsAt'],
  });
export type ItemEvent = z.infer<typeof ItemEventSchema>;

/** Optional ask/offer details on a `post` (a mutual-aid listing). */
export const ItemListingSchema = z.object({
  kind: z.enum(['ask', 'offer']),
  status: z.enum(['open', 'closed']).default('open'),
});
export type ItemListing = z.infer<typeof ItemListingSchema>;

/** Optional vouch (endorsement) details on a `post` about another member. */
export const ItemVouchKindSchema = z.enum(['met', 'skill', 'worked-with']);
export type ItemVouchKind = z.infer<typeof ItemVouchKindSchema>;

export const ItemVouchSchema = z
  .object({
    subjectDid: z
      .string()
      .max(255)
      .regex(/^did:web:[A-Za-z0-9._%:\-]+$/, 'Subject DID must be a valid did:web: identifier'),
    subjectSiteUrl: z
      .string()
      .max(500)
      .regex(/^https?:\/\/[^\s]+$/i, 'Subject site URL must start with http:// or https://'),
    subjectName: z.string().max(120).optional(),
    kind: ItemVouchKindSchema,
    skill: z.string().max(60).optional(),
  })
  .refine((v) => v.kind !== 'skill' || Boolean(v.skill && v.skill.trim().length > 0), {
    message: 'A skill vouch needs a skill name (up to 60 characters)',
    path: ['skill'],
  });
export type ItemVouch = z.infer<typeof ItemVouchSchema>;

export const ItemAudienceSchema = z.enum(['public', 'friends']);
export type ItemAudience = z.infer<typeof ItemAudienceSchema>;

export const SharedItemSchema = z.object({
  id: z.string(),
  canonicalUrl: z.string(), // e.g., https://alice.example/api/items.json#item-456
  type: SharedItemTypeSchema,
  /** 'public' (default) appears on the public static site; 'friends' is encrypted into /api/friends-feed.enc.json for mutual friends only. */
  audience: ItemAudienceSchema.default('public').optional().catch('public'),
  title: z.string(),
  targetUrl: z.string(),    // Indexed target URL (a friend's photo/item URL, or any website)
  targetAuthorUrl: z.string().optional(),
  targetAuthorName: z.string().optional(),
  viaUrl: z.string().optional(), // If re-shared via another friend in the ring
  category: z.string().default('general'), // e.g., 'article', 'photo', 'music', 'book', 'tool', 'place'
  commentary: z.string().default(''),
  mediaUrl: z.string().default(''),
  rating: z.number().min(1).max(5).optional(),
  tags: z.array(z.string()).default([]),
  createdAt: z.string(),
  /** Set when the item has been edited since it was first published. */
  updatedAt: z.string().optional().catch(undefined),
  /** Event details (posts only). Invalid details are dropped rather than rejecting the item. */
  event: ItemEventSchema.optional().catch(undefined),
  /** Ask/offer details (posts only). */
  listing: ItemListingSchema.optional().catch(undefined),
  /** Vouch details (posts only). */
  vouch: ItemVouchSchema.optional().catch(undefined),
  /** Immutable URL slug for shareable post pages (`<id>-<title-slug>`, posts only). */
  slug: z.string().optional(),
  /** Relative URL of the post's shareable page (`posts/<slug>/`, posts only). */
  pageUrl: z.string().optional(),
});
export type SharedItem = z.infer<typeof SharedItemSchema>;

/**
 * A list of items that skips the ones it can't read (for example a type added by a newer Studio)
 * instead of rejecting the whole document, so new item types never break older readers again.
 * Signatures are always checked on the raw JSON, so skipping an item doesn't weaken them.
 */
export const TolerantSharedItemListSchema = z.array(z.unknown()).transform((raw) =>
  raw.flatMap((entry) => {
    const parsed = SharedItemSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  })
);

/**
 * When a site publishes only its recent items, `items.json` says so: `since` is the oldest
 * `createdAt` it contains, and `months` lists the signed monthly archives of everything older.
 * Readers must not treat items older than `since` as deleted just because they're missing.
 */
export const ItemsArchiveIndexSchema = z.object({
  since: z.string(),
  months: z.array(
    z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      url: z.string(),
      count: z.number(),
      sha256: z.string().optional(),
    })
  ),
});
export type ItemsArchiveIndex = z.infer<typeof ItemsArchiveIndexSchema>;

export const ItemsDocumentSchema = z.object({
  schemaVersion: z.string().default(WEBRING_SCHEMA_VERSION),
  siteUrl: z.string(),
  did: z.string(),
  updatedAt: z.string(),
  items: TolerantSharedItemListSchema,
  archive: ItemsArchiveIndexSchema.optional().catch(undefined),
  proof: SignatureProofSchema.optional(),
});
export type ItemsDocument = z.infer<typeof ItemsDocumentSchema>;

/**
 * Connections, Webrings & Verified Endorsements (/api/connections.json)
 */
export const FriendVisibilitySchema = z.enum(['private', 'public']);
export type FriendVisibility = z.infer<typeof FriendVisibilitySchema>;

/**
 * Client-side moderation, keyed by site URL. `mute` hides a site from the local feed only;
 * `block` also drops its endorsements from the published site and stops crawling it.
 */
export const ModerationActionSchema = z.enum(['mute', 'block']);
export type ModerationAction = z.infer<typeof ModerationActionSchema>;

export const FriendKeyStatusSchema = z.enum(['unverified', 'pinned', 'changed']);
export type FriendKeyStatus = z.infer<typeof FriendKeyStatusSchema>;

export const ConnectionStateSchema = z.enum(['following', 'pending_out', 'pending_in', 'friend']);
export type ConnectionState = z.infer<typeof ConnectionStateSchema>;

export const FriendConnectionSchema = z.object({
  id: z.string(),
  siteUrl: z.string(),
  did: z.string().optional(),
  displayName: z.string(),
  handle: z.string().default(''),
  avatarUrl: z.string().default(''),
  bio: z.string().default(''),
  relationship: z.array(z.string()).default(['friend']), // XFN-inspired: 'friend', 'met', 'kin', 'muse', 'colleague'
  visibility: FriendVisibilitySchema.default('private').optional(),
  /** Local only: one-way 'following', pending handshake, or mutual 'friend'. */
  connectionState: ConnectionStateSchema.default('following').optional(),
  /** Local only: pinned X25519 keyAgreement public key (base64url) for Friends-Only E2EE. */
  x25519PublicKey: z.string().optional(),
  /** Local only: ISO timestamp when mutual friend handshake completed. */
  handshakeAcceptedAt: z.string().optional(),
  /** True when this friend is part of "Your Circle" (inner circle directory & Neighborhood Feed filter). */
  inCircle: z.boolean().default(false).optional(),
  /** True when this friend's verified profile.json has isAgent: true. */
  isAgent: z.boolean().optional(),
  /** Cached secondary mirror URLs advertised in this friend's signed profile.json / did.json. */
  mirrorUrls: z.array(z.string()).max(3).optional(),
  pinnedPublicKeyPem: z.string().optional(),
  keyStatus: FriendKeyStatusSchema.default('unverified').optional(),
  lastCrawledAt: z.string().optional(),
  /** Local only, never exported: last verified manifest.updatedAt observed from this friend's site. */
  lastPublishedAt: z.string().optional(),
  addedAt: z.string(),
  // Local only, never exported: why the last sync couldn't use one of this friend's documents
  lastSyncError: z.string().optional(),
  lastSyncErrorAt: z.string().optional(),
  // Local only, never exported: fingerprints for reviewing a changed key (SPKI SHA-256, hex)
  pinnedFingerprint: z.string().optional(),
  candidateFingerprint: z.string().optional(),
  candidateFirstSeenAt: z.string().optional(),
  /** The site has served more than one new key since the candidate was recorded. */
  candidateConflict: z.boolean().optional(),
});
export type FriendConnection = z.infer<typeof FriendConnectionSchema>;

export const WebringMembershipSchema = z.object({
  id: z.string(),
  name: z.string(),
  hubUrl: z.string(),
  description: z.string().default(''),
  prevSiteUrl: z.string().optional(),
  nextSiteUrl: z.string().optional(),
  joinedAt: z.string(),
  // v2: lets the site render small rings sensibly and link Random to the ring directory
  memberCount: z.number().optional(),
  directoryUrl: z.string().optional(),
  // v3: the other sites in rotation, so Random still lands on a member when the hub can't be read
  rotationUrls: z.array(z.string()).optional(),
});
export type WebringMembership = z.infer<typeof WebringMembershipSchema>;

/**
 * Verified back-interactions discovered by crawling friends' items.json
 */
export const EndorsementItemSchema = z.object({
  id: z.string(),
  targetCanonicalUrl: z.string(), // Which of OUR items/photos was liked or shared
  authorSiteUrl: z.string(),
  authorName: z.string(),
  authorAvatarUrl: z.string().default(''),
  type: SharedItemTypeSchema,
  commentary: z.string().default(''),
  sourceItemUrl: z.string(),
  createdAt: z.string(),
  verifiedSignature: z.boolean().default(false),
});
export type EndorsementItem = z.infer<typeof EndorsementItemSchema>;

export const ConnectionsDocumentSchema = z.object({
  schemaVersion: z.string().default(WEBRING_SCHEMA_VERSION),
  siteUrl: z.string(),
  did: z.string(),
  updatedAt: z.string(),
  friends: z.array(FriendConnectionSchema),
  webrings: z.array(WebringMembershipSchema),
  // Endorsements of a type this version doesn't know are skipped, not fatal (see TolerantSharedItemListSchema)
  endorsements: z
    .array(z.unknown())
    .default([])
    .transform((raw) =>
      raw.flatMap((entry) => {
        const parsed = EndorsementItemSchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      })
    ),
  proof: SignatureProofSchema.optional(),
});
export type ConnectionsDocument = z.infer<typeof ConnectionsDocumentSchema>;

/**
 * Ring file (the ring's "hub" in code): a ring's signed member list, published by its maintainer
 * (api/rings/<slug>.json). Unrelated to Webring Hubs, the optional third-party servers in
 * electron/services/webringHubService.ts.
 */
export const WebringHubDocumentSchema = z.object({
  schemaVersion: z.string().default(WEBRING_SCHEMA_VERSION),
  name: z.string(),
  description: z.string(),
  hubUrl: z.string(),
  maintainerUrl: z.string(),
  updatedAt: z.string(),
  members: z.array(
    z.object({
      siteUrl: z.string(),
      displayName: z.string(),
      did: z.string().optional(),
      joinedAt: z.string(),
      // v2: false = still a member, but skipped by Prev / Next / Random
      inRotation: z.boolean().optional(),
      // v3: copied from the member's verified profile.json, for the ring page's member cards
      avatarUrl: z.string().optional(),
      tagline: z.string().optional(),
    })
  ),
  // v2 fields (v1 hubs omit them; v1 readers ignore them)
  maintainerDid: z.string().optional(),
  status: z.enum(['active', 'closed']).optional(),
  directoryUrl: z.string().optional(),
  // v3: how the ring page looks (rules are Markdown); older readers ignore them
  tagline: z.string().optional(),
  rules: z.string().optional(),
  bannerUrl: z.string().optional(),
  accent: z.string().optional(),
  proof: SignatureProofSchema.optional(),
});
export type WebringHubDocument = z.infer<typeof WebringHubDocumentSchema>;
export type WebringHubMember = WebringHubDocument['members'][number];

/**
 * A private, signed request to join a ring. The applicant signs it with their site key and sends
 * it to the maintainer as a `webring://ring-request?token=…` link; nothing is published.
 */
export const RingJoinRequestSchema = z.object({
  type: z.literal('webring-join-request'),
  version: z.literal(1),
  hubUrl: z.string(),
  siteUrl: z.string(),
  did: z.string(),
  displayName: z.string().max(120),
  createdAt: z.string(),
  proof: SignatureProofSchema.optional(),
});
export type RingJoinRequest = z.infer<typeof RingJoinRequestSchema>;

export function encodeRingRequestToken(request: RingJoinRequest): string {
  return Buffer.from(JSON.stringify(request), 'utf8').toString('base64url');
}

export function decodeRingRequestToken(token: string): RingJoinRequest {
  const raw = JSON.parse(Buffer.from(token.trim(), 'base64url').toString('utf8'));
  return RingJoinRequestSchema.parse(raw);
}

export function buildRingRequestUri(token: string): string {
  return `webring://ring-request?token=${encodeURIComponent(token)}`;
}

/**
 * Reads a `webring://ring-request?token=…` link (or a bare token). Kept separate from
 * `parseWebringUri`, which falls back to `share` for unknown actions.
 */
export function parseRingRequestUri(uriOrToken: string): string | null {
  const trimmed = uriOrToken.trim();
  if (!trimmed.startsWith('webring:') && !trimmed.startsWith('circle:')) return trimmed || null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname !== 'ring-request' && parsed.pathname.replace(/^\/+/, '') !== 'ring-request') {
      return null;
    }
    return parsed.searchParams.get('token');
  } catch {
    return null;
  }
}

/**
 * A private, signed "I added you as a friend" notice. The sender signs it with their site key and
 * sends it however they like as a `webring://friend-notice?token=…` link; nothing is published.
 */
export const FriendNoticeSchema = z.object({
  type: z.literal('webring-friend-notice'),
  version: z.literal(1),
  siteUrl: z.string(),
  did: z.string(),
  displayName: z.string().max(120),
  avatarUrl: z.string().max(2048).optional(),
  /** The site of the person who was added. */
  friendUrl: z.string(),
  createdAt: z.string(),
  proof: SignatureProofSchema.optional(),
});
export type FriendNoticeDocument = z.infer<typeof FriendNoticeSchema>;

export function encodeFriendNoticeToken(notice: FriendNoticeDocument): string {
  return Buffer.from(JSON.stringify(notice), 'utf8').toString('base64url');
}

export function decodeFriendNoticeToken(token: string): FriendNoticeDocument {
  const raw = JSON.parse(Buffer.from(token.trim(), 'base64url').toString('utf8'));
  return FriendNoticeSchema.parse(raw);
}

export function buildFriendNoticeUri(token: string): string {
  return `webring://friend-notice?token=${encodeURIComponent(token)}`;
}

/** Reads a `webring://friend-notice?token=…` link (or a bare token). */
export function parseFriendNoticeUri(uriOrToken: string): string | null {
  const trimmed = uriOrToken.trim();
  if (!trimmed.startsWith('webring:') && !trimmed.startsWith('circle:')) return trimmed || null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname !== 'friend-notice' && parsed.pathname.replace(/^\/+/, '') !== 'friend-notice') {
      return null;
    }
    return parsed.searchParams.get('token');
  } catch {
    return null;
  }
}

/**
 * v2 mutual Friend Handshake document (request or accept), signed with sender's Ed25519 key
 * and carrying the sender's X25519 keyAgreement public key for Friends-Only E2EE feeds.
 */
export const FriendHandshakeSchema = z.object({
  type: z.enum(['webring-friend-request', 'webring-friend-accept']),
  version: z.literal(2),
  nonce: z.string().min(8).max(128),
  senderSiteUrl: z.string(),
  senderDid: z.string(),
  senderDisplayName: z.string().max(120),
  senderAvatarUrl: z.string().max(2048).optional(),
  senderX25519PublicKey: z.string().min(32).max(256),
  recipientSiteUrl: z.string(),
  recipientDid: z.string(),
  note: z.string().max(280).optional(),
  createdAt: z.string(),
  expiresAt: z.string(),
  proof: SignatureProofSchema.optional(),
});
export type FriendHandshakeDocument = z.infer<typeof FriendHandshakeSchema>;

export function encodeFriendHandshakeToken(doc: FriendHandshakeDocument): string {
  return Buffer.from(JSON.stringify(doc), 'utf8').toString('base64url');
}

export function decodeFriendHandshakeToken(token: string): FriendHandshakeDocument {
  const raw = JSON.parse(Buffer.from(token.trim(), 'base64url').toString('utf8'));
  return FriendHandshakeSchema.parse(raw);
}

export function buildFriendHandshakeUri(doc: FriendHandshakeDocument): string {
  const action = doc.type === 'webring-friend-accept' ? 'friend-accept' : 'friend-request';
  return `webring://${action}?token=${encodeURIComponent(encodeFriendHandshakeToken(doc))}`;
}

export function parseFriendHandshakeUri(uriOrToken: string): string | null {
  const trimmed = uriOrToken.trim();
  if (!trimmed.startsWith('webring:')) return trimmed || null;
  try {
    const parsed = new URL(trimmed);
    const hostOrPath = parsed.hostname || parsed.pathname.replace(/^\/+/, '');
    if (hostOrPath !== 'friend-request' && hostOrPath !== 'friend-accept') {
      return null;
    }
    return parsed.searchParams.get('token');
  } catch {
    return null;
  }
}

export function extractX25519KeyFromDidDocument(didDoc: DidDocument): string | undefined {
  const entries = didDoc.keyAgreement;
  if (!entries || entries.length === 0) return undefined;
  const entry = entries.find((e) => e.publicKeyBase64Url || e.publicKeyPem);
  return entry?.publicKeyBase64Url || entry?.publicKeyPem || undefined;
}

/**
 * Prev / next neighbours for `siteUrl` among members in rotation. Returns nothing for a site
 * that isn't a member (no more "prev = last, next = first" for outsiders).
 */
export function computeRingNeighbors(
  members: Array<{ siteUrl: string; inRotation?: boolean }>,
  siteUrl: string
): {
  isMember: boolean;
  prevSiteUrl?: string;
  nextSiteUrl?: string;
  rotationUrls: string[];
  memberCount: number;
} {
  const me = normalizeSiteUrl(siteUrl);
  const all = members.map((m) => ({ ...m, siteUrl: normalizeSiteUrl(m.siteUrl) }));
  const isMember = all.some((m) => m.siteUrl === me);
  const rotation = all.filter((m) => m.inRotation !== false || m.siteUrl === me);
  if (!isMember || rotation.length < 2) {
    return { isMember, rotationUrls: [], memberCount: all.length };
  }
  const idx = rotation.findIndex((m) => m.siteUrl === me);
  const rotationUrls = [...new Set(rotation.map((m) => m.siteUrl).filter((url) => url !== me))];
  return {
    isMember,
    prevSiteUrl: rotation[(idx - 1 + rotation.length) % rotation.length].siteUrl,
    nextSiteUrl: rotation[(idx + 1) % rotation.length].siteUrl,
    rotationUrls,
    memberCount: all.length,
  };
}

/**
 * Short, stable fingerprint of a public key, used to recognise a banned key on a new domain.
 */
export function publicKeyFingerprint(publicKeyPem: string): string {
  return getNodeCrypto().createHash('sha256').update(publicKeyPem.trim()).digest('hex').slice(0, 32);
}

/**
 * Complete Hydrated Bundle for the Standalone Profile Site
 */
export interface CompleteSiteBundle {
  didDocument: DidDocument;
  manifest: WebringManifest;
  profile: ProfileDocument;
  albums: AlbumsDocument;
  items: ItemsDocument;
  connections: ConnectionsDocument;
  /** Published bundles only: signed monthly archives of items older than the recent window. */
  archives?: Array<{ path: string; doc: ItemsDocument }>;
  /** Optional Ed25519-signed, X25519+AES-256-GCM encrypted feed for mutual Friends only (/api/friends-feed.enc.json). */
  friendsFeed?: Record<string, unknown>;
}

/**
 * Local Studio Workspace (strictly local to Circle Studio; never exported to public static sites).
 * Personas can belong to 0, 1, or multiple Workspaces (M:N membership).
 */
export type WorkspaceIntent = 'social' | 'agent-dev' | 'community' | 'hobby' | 'custom';

export const WORKSPACE_INTENT_LABELS: Record<WorkspaceIntent, string> = {
  social: 'Social Media',
  'agent-dev': 'Agent Dev',
  community: 'Community',
  hobby: 'Hobby & Personal',
  custom: 'Custom',
};

export const WORKSPACE_COLORS = [
  '#6366f1', // indigo
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#a855f7', // purple
  '#f97316', // orange
  '#3b82f6', // blue
] as const;

export interface WorkspaceSummary {
  id: string;
  name: string;
  description?: string;
  intent: WorkspaceIntent;
  color: string;
  lastActivePersonaId?: string;
  createdAt: string;
  personaCount: number;
}

export interface CreateWorkspaceInput {
  name: string;
  description?: string;
  intent?: WorkspaceIntent;
  color?: string;
  /** Optional persona IDs to include in the new workspace (personas keep any other workspace memberships). */
  memberPersonaIds?: string[];
}

export interface UpdateWorkspaceInput {
  name?: string;
  description?: string;
  intent?: WorkspaceIntent;
  color?: string;
  /** Optional full set of persona IDs that should be members of this workspace. */
  memberPersonaIds?: string[];
}

export interface WorkspaceScopedMcpTokenSummary {
  id: string;
  workspaceId: string;
  label: string;
  createdAt: string;
  /** Non-secret prefix/suffix hint for UI display (never the full secret). */
  tokenHint: string;
}

/**
 * Local Studio Persona Summary (Strict Compartmentalization)
 */
export interface PersonaSummary {
  id: string;
  label: string;          // Internal Studio nickname (never exported in public JSON)
  workspaceIds: string[]; // Local Studio Workspace memberships (0 or more; never exported in public JSON)
  displayName: string;
  handle: string;
  siteUrl: string;
  did: string;
  avatarUrl: string;
  theme: ProfileTheme;
  dbFileName: string;
  mediaDirName: string;
  createdAt: string;
  /** Optional persona role classification for human-orchestrated local agent workspaces. */
  kind?: 'human' | 'agent';
  /** True when the persona's Profile & Identity "Is Agent" checkbox is enabled. */
  isAgent?: boolean;
  agentRole?: string;
  stats?: {
    photoCount: number;
    itemCount: number;
    friendCount: number;
  };
}

export interface CreatePersonaInput {
  label: string;
  displayName: string;
  /** Optional local Workspace IDs to assign the new persona to (defaults to active workspace if one is active, else []). */
  workspaceIds?: string[];
  siteUrl?: string;
  handle?: string;
  tagline?: string;
  bio?: string;
  avatarUrl?: string;
  theme?: ProfileTheme;
  kind?: 'human' | 'agent';
  agentRole?: string;
}

// ============================================================================
// 2. Identity (did:web), Canonical URL, and Ed25519 Crypto Helpers
// ============================================================================

/** Where a new profile points until the user sets their real site address. */
export const PLACEHOLDER_SITE_URL = 'https://my-profile.local';
export const PLACEHOLDER_DISPLAY_NAME = 'Your Name';

export function isPlaceholderSiteUrl(siteUrl: string): boolean {
  return normalizeSiteUrl(siteUrl) === PLACEHOLDER_SITE_URL;
}

/**
 * Normalizes a site URL (removes trailing slash, ensures protocol)
 */
export function normalizeSiteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return PLACEHOLDER_SITE_URL;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${pathname}`;
  } catch {
    return withProto.replace(/\/+$/, '');
  }
}

/**
 * True when `url` lives under `siteUrl` (same origin and path prefix), e.g. a friend's
 * canonical item URL must sit on that friend's own site so it can't overwrite another peer's rows.
 */
/** Top-level folders the generator writes itself; a ring page can't live inside them. */
const RESERVED_RING_PAGE_ROOTS = new Set(['api', 'media', 'albums', '.well-known', 'did.json', 'index.html']);

/**
 * A ring page address on the maintainer's site ("/webring", "webring/" or "webring/index.html")
 * as the file the generator writes ("webring/index.html"). Throws for paths it can't use.
 */
export function normalizeRingPagePath(input: string): string {
  const segments = input
    .trim()
    .toLowerCase()
    .replace(/\/index\.html$/, '')
    .split('/')
    .filter(Boolean);
  if (segments.length === 0) {
    throw new Error('Choose a page address, such as /webring.');
  }
  if (segments.some((segment) => !/^[a-z0-9][a-z0-9-]*$/.test(segment))) {
    throw new Error('Page addresses can only use letters, numbers and dashes, such as /webring or /rings/photo-ring.');
  }
  if (RESERVED_RING_PAGE_ROOTS.has(segments[0])) {
    throw new Error(`/${segments[0]} is used by the rest of your site. Choose another address.`);
  }
  return `${segments.join('/')}/index.html`;
}

export function isUrlWithinSite(url: string, siteUrl: string): boolean {
  try {
    const target = new URL(url);
    const base = new URL(normalizeSiteUrl(siteUrl));
    if (target.origin.toLowerCase() !== base.origin.toLowerCase()) return false;
    const basePath = base.pathname.replace(/\/+$/, '');
    return !basePath || target.pathname === basePath || target.pathname.startsWith(`${basePath}/`);
  } catch {
    return false;
  }
}

/**
 * Converts an HTTP(S) site URL into a W3C / ATProto compatible did:web identifier.
 * Example: https://alice.example.com/profile -> did:web:alice.example.com:profile
 */
export function siteUrlToDidWeb(siteUrl: string): string {
  try {
    const parsed = new URL(normalizeSiteUrl(siteUrl));
    const host = parsed.port ? `${parsed.hostname}%3A${parsed.port}` : parsed.hostname;
    const pathSegments = parsed.pathname
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg));
    if (pathSegments.length > 0) {
      return `did:web:${host}:${pathSegments.join(':')}`;
    }
    return `did:web:${host}`;
  } catch {
    return 'did:web:localhost';
  }
}

export type AlbumDisplay = 'card' | 'expanded';

/** Albums written before the setting existed are posted. */
export function albumIsPosted(album: { postToFeed?: boolean }): boolean {
  return album.postToFeed !== false;
}

export function albumDisplay(album: { display?: string }): AlbumDisplay {
  return album.display === 'expanded' ? 'expanded' : 'card';
}

/** Slug base from a title; callers add the -2, -3 uniqueness suffix. */
export function slugifyAlbumTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'album'
  );
}

export function albumPagePath(slug: string): string {
  return `albums/${slug}/index.html`;
}

/**
 * Immutable URL slug for a shareable post page: `<id>-<title-slug>` (or `<id>` if untitled).
 * Because `id` is already globally unique (`item-<8 hex>`), the slug is guaranteed unique and
 * never needs to change if the post is later edited.
 */
export function buildPostSlug(id: string, title: string): string {
  const safeId =
    String(id || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '')
      .replace(/^-+|-+$/g, '') || 'post';
  const titleSlug = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return titleSlug ? `${safeId}-${titleSlug}` : safeId;
}

export function postPagePath(slug: string): string {
  return `posts/${slug}/index.html`;
}

export function postPageUrl(slug: string): string {
  return `posts/${slug}/`;
}

export function buildPostAbsolutePageUrl(siteUrl: string, slug: string): string {
  return `${normalizeSiteUrl(siteUrl)}/posts/${slug}/`;
}

/**
 * A Media Library address that is safe to use as a file path: `media/` then plain path segments
 * (letters, digits, `_`, `-`, `.`), none empty or starting with a dot. No `?`, `#`, `%`, `\` or
 * `..`, so it can never point outside the library or the export folder.
 */
export function isSafeLocalMediaUrl(url: string): boolean {
  if (!/^media\/[A-Za-z0-9][A-Za-z0-9/_.-]*$/.test(url)) return false;
  return url.split('/').every((segment) => segment !== '' && !segment.startsWith('.'));
}

/** An image field's value: '' or a web address are fine; a `media/` address must be a safe one. */
export function isAllowedMediaReference(value: string | undefined | null): boolean {
  const v = (value || '').trim();
  return !/^media\//i.test(v) || isSafeLocalMediaUrl(v);
}

/** Throws a readable error for an image field naming an unsafe `media/` address. */
export function assertAllowedMediaReference(value: string | undefined | null, field = 'image'): void {
  if (!isAllowedMediaReference(value)) {
    throw new Error(`This ${field} address isn't valid. Choose the image from the Media Library again.`);
  }
}

/**
 * Builds a canonical item URL indexed to the user's hosted website structure.
 */
export function buildCanonicalUrl(
  siteUrl: string,
  collection: 'albums' | 'photos' | 'items',
  id: string
): string {
  const base = normalizeSiteUrl(siteUrl);
  if (collection === 'albums') {
    return `${base}/api/albums.json#album-${id}`;
  }
  if (collection === 'photos') {
    return `${base}/api/albums.json#photo-${id}`;
  }
  return `${base}/api/items.json#item-${id}`;
}

/**
 * Generates an Ed25519 keypair in PEM format for signing static JSON files.
 */
export function generateIdentityKeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const nodeCrypto = getNodeCrypto();
  const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

/**
 * Deterministically serializes a JSON object (excluding 'proof') for cryptographic signing.
 */
export function canonicalizeJson(obj: Record<string, unknown>): string {
  const clone: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (key === 'proof') continue;
    const val = obj[key];
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      clone[key] = JSON.parse(canonicalizeJson(val as Record<string, unknown>));
    } else {
      clone[key] = val;
    }
  }
  return JSON.stringify(clone);
}

/**
 * A published document's fingerprint: SHA-256 (hex) of exactly what its signature covers
 * (`canonicalizeJson`, which leaves out `proof`). Readers hash the JSON as fetched, before any
 * schema parsing, so writer and reader agree.
 */
export function documentFingerprint(doc: Record<string, unknown>): string {
  return getNodeCrypto().createHash('sha256').update(canonicalizeJson(doc), 'utf8').digest('hex');
}

/**
 * Signs a JSON payload using the owner's Ed25519 private key and attaches a `proof` object.
 */
export function signDocument<T extends Record<string, unknown>>(
  doc: T,
  did: string,
  privateKeyPem: string,
  /** A fixed signing time gives identical bytes for identical content (Ed25519 is deterministic). */
  created?: string
): T & { proof: SignatureProof } {
  const nodeCrypto = getNodeCrypto();
  const canonicalPayload = canonicalizeJson(doc);
  const signature = nodeCrypto.sign(null, Buffer.from(canonicalPayload, 'utf8'), privateKeyPem);
  const proof: SignatureProof = {
    type: 'Ed25519Signature2020',
    created: created || new Date().toISOString(),
    verificationMethod: `${did}#key-1`,
    signatureValue: signature.toString('base64url'),
  };
  return { ...doc, proof };
}

/**
 * Verifies the `proof` signature on a fetched JSON document against the author's public key PEM.
 */
export function verifyDocumentSignature(
  doc: Record<string, unknown> & { proof?: SignatureProof },
  publicKeyPem: string
): boolean {
  try {
    if (!doc.proof || !doc.proof.signatureValue) return false;
    const nodeCrypto = getNodeCrypto();
    const canonicalPayload = canonicalizeJson(doc);
    const sigBuffer = Buffer.from(doc.proof.signatureValue, 'base64url');
    return nodeCrypto.verify(null, Buffer.from(canonicalPayload, 'utf8'), publicKeyPem, sigBuffer);
  } catch {
    return false;
  }
}

/**
 * Signs a KeyRotationCertificate using the persona's OLD Ed25519 private key so peers who
 * pinned the old public key via TOFU can cryptographically verify the transition to the new key.
 */
export function createKeyRotationCertificate(params: {
  siteUrl: string;
  oldPublicKeyPem: string;
  oldPrivateKeyPem: string;
  newPublicKeyPem: string;
  rotatedAt?: string;
}): KeyRotationCertificate {
  const normalizedUrl = normalizeSiteUrl(params.siteUrl);
  const did = siteUrlToDidWeb(normalizedUrl);
  const rotatedAt = params.rotatedAt || new Date().toISOString();
  const unsigned = {
    type: 'webring-key-rotation' as const,
    did,
    siteUrl: normalizedUrl,
    oldPublicKeyPem: params.oldPublicKeyPem.trim(),
    newPublicKeyPem: params.newPublicKeyPem.trim(),
    rotatedAt,
  };
  return signDocument(unsigned, did, params.oldPrivateKeyPem, rotatedAt);
}

/**
 * Signs an M-of-N SocialRecoveryPolicy with the owner's current Ed25519 private key.
 */
export function createSocialRecoveryPolicy(params: {
  siteUrl: string;
  threshold: number;
  guardians: RecoveryGuardian[];
  ownerPrivateKeyPem: string;
  updatedAt?: string;
}): SocialRecoveryPolicy {
  const siteUrl = normalizeSiteUrl(params.siteUrl);
  const did = siteUrlToDidWeb(siteUrl);
  const deduped: RecoveryGuardian[] = [];
  const seen = new Set<string>();
  for (const g of params.guardians) {
    const key = g.did.trim().toLowerCase();
    if (!key || seen.has(key) || !g.publicKeyPem.trim()) continue;
    seen.add(key);
    deduped.push({
      did: g.did.trim(),
      siteUrl: normalizeSiteUrl(g.siteUrl),
      ...(g.displayName ? { displayName: g.displayName.trim() } : {}),
      publicKeyPem: g.publicKeyPem.trim(),
      publicKeyFingerprint: publicKeyFingerprint(g.publicKeyPem),
    });
  }
  if (deduped.length === 0) {
    throw new Error('At least one verified friend guardian is required.');
  }
  const threshold = Math.max(1, Math.min(deduped.length, Math.floor(params.threshold)));
  const updatedAt = params.updatedAt || new Date().toISOString();
  const unsigned = {
    type: 'webring-social-recovery-policy' as const,
    did,
    siteUrl,
    threshold,
    guardians: deduped,
    updatedAt,
  };
  return signDocument(unsigned, did, params.ownerPrivateKeyPem, updatedAt);
}

/**
 * Builds an unsigned SocialRecoveryRequest on a replacement device to send to guardians for co-signing.
 */
export function createSocialRecoveryRequest(params: {
  siteUrl: string;
  oldPublicKeyPem: string;
  newPublicKeyPem: string;
  requestedAt?: string;
}): SocialRecoveryRequest {
  const siteUrl = normalizeSiteUrl(params.siteUrl);
  const did = siteUrlToDidWeb(siteUrl);
  return {
    type: 'webring-social-recovery',
    did,
    siteUrl,
    oldPublicKeyPem: params.oldPublicKeyPem.trim(),
    newPublicKeyPem: params.newPublicKeyPem.trim(),
    requestedAt: params.requestedAt || new Date().toISOString(),
  };
}

/**
 * Co-signs a friend's SocialRecoveryRequest using the guardian's Ed25519 private key.
 */
export function signSocialRecoveryAsGuardian(params: {
  request: SocialRecoveryRequest;
  guardianSiteUrl: string;
  guardianPublicKeyPem: string;
  guardianPrivateKeyPem: string;
  signedAt?: string;
}): GuardianCoSignature {
  const guardianSiteUrl = normalizeSiteUrl(params.guardianSiteUrl);
  const guardianDid = siteUrlToDidWeb(guardianSiteUrl);
  const signedAt = params.signedAt || new Date().toISOString();
  const signed = signDocument(
    {
      type: 'webring-social-recovery',
      did: params.request.did,
      siteUrl: normalizeSiteUrl(params.request.siteUrl),
      oldPublicKeyPem: params.request.oldPublicKeyPem.trim(),
      newPublicKeyPem: params.request.newPublicKeyPem.trim(),
      requestedAt: params.request.requestedAt,
    },
    guardianDid,
    params.guardianPrivateKeyPem,
    signedAt
  );
  return {
    guardianDid,
    guardianSiteUrl,
    guardianPublicKeyPem: params.guardianPublicKeyPem.trim(),
    signedAt,
    proof: signed.proof,
  };
}

/**
 * Verifies an M-of-N SocialRecoveryCertificate against a pinned `oldPublicKeyPem`:
 *  1. `cert.policy` must be signed by `pinnedPublicKeyPem` for the same DID and siteUrl.
 *  2. At least `cert.policy.threshold` distinct guardians listed in `cert.policy.guardians`
 *     must have valid Ed25519 co-signatures over the canonical SocialRecoveryRequest.
 */
export function verifySocialRecoveryCertificate(params: {
  cert: SocialRecoveryCertificate;
  pinnedPublicKeyPem: string;
  did: string;
  siteUrl: string;
}): boolean {
  const { cert } = params;
  if (!cert || cert.type !== 'webring-social-recovery') return false;
  const expectedSite = normalizeSiteUrl(params.siteUrl);
  if (cert.did !== params.did || normalizeSiteUrl(cert.siteUrl) !== expectedSite) return false;
  const pinnedKey = params.pinnedPublicKeyPem.trim();
  if ((cert.oldPublicKeyPem || '').trim() !== pinnedKey) return false;
  if (!(cert.newPublicKeyPem || '').trim()) return false;

  const policy = cert.policy;
  if (!policy || policy.type !== 'webring-social-recovery-policy') return false;
  if (policy.did !== params.did || normalizeSiteUrl(policy.siteUrl) !== expectedSite) return false;
  if (!Array.isArray(policy.guardians) || policy.guardians.length === 0) return false;
  if (policy.threshold < 1 || policy.threshold > policy.guardians.length) return false;
  if (
    !verifyDocumentSignature(
      policy as unknown as Record<string, unknown> & { proof?: SignatureProof },
      pinnedKey
    )
  ) {
    return false;
  }

  const guardianByDid = new Map<string, RecoveryGuardian>();
  for (const g of policy.guardians) {
    if (g.did && g.publicKeyPem) {
      guardianByDid.set(g.did.trim(), g);
    }
  }

  const canonicalRequest = {
    type: 'webring-social-recovery',
    did: cert.did,
    siteUrl: normalizeSiteUrl(cert.siteUrl),
    oldPublicKeyPem: cert.oldPublicKeyPem.trim(),
    newPublicKeyPem: cert.newPublicKeyPem.trim(),
    requestedAt: cert.requestedAt,
  };

  const validGuardians = new Set<string>();
  for (const sig of cert.signatures || []) {
    if (!sig || !sig.guardianDid || !sig.proof) continue;
    const gDid = sig.guardianDid.trim();
    if (validGuardians.has(gDid)) continue;
    const authorized = guardianByDid.get(gDid);
    if (!authorized) continue;
    if (sig.guardianPublicKeyPem.trim() !== authorized.publicKeyPem.trim()) continue;
    const ok = verifyDocumentSignature(
      { ...canonicalRequest, proof: sig.proof },
      authorized.publicKeyPem.trim()
    );
    if (ok) {
      validGuardians.add(gDid);
    }
  }

  return validGuardians.size >= policy.threshold;
}

/**
 * Verifies whether a list of KeyRotationCertificates and/or SocialRecoveryCertificates forms a
 * valid Ed25519-signed chain from `pinnedPublicKeyPem` to `targetPublicKeyPem`.
 */
export function verifyKeyRotationChain(params: {
  pinnedPublicKeyPem: string;
  targetPublicKeyPem: string;
  did: string;
  siteUrl: string;
  certificates?: KeyRotationEntry[];
}): boolean {
  const startKey = params.pinnedPublicKeyPem.trim();
  const targetKey = params.targetPublicKeyPem.trim();
  if (!startKey || !targetKey) return false;
  if (startKey === targetKey) return true;
  const certs = params.certificates;
  if (!Array.isArray(certs) || certs.length === 0) return false;

  const expectedSite = normalizeSiteUrl(params.siteUrl);
  const visited = new Set<string>([startKey]);
  let currentKey = startKey;
  const maxHops = Math.min(certs.length, 10);

  for (let hop = 0; hop < maxHops; hop++) {
    const nextCert = certs.find((c) => {
      if (!c || typeof c !== 'object') return false;
      if ((c.oldPublicKeyPem || '').trim() !== currentKey) return false;
      const nextKey = (c.newPublicKeyPem || '').trim();
      if (!nextKey || visited.has(nextKey)) return false;
      if (c.did !== params.did || normalizeSiteUrl(c.siteUrl) !== expectedSite) return false;
      if (c.type === 'webring-social-recovery') {
        return verifySocialRecoveryCertificate({
          cert: c,
          pinnedPublicKeyPem: currentKey,
          did: params.did,
          siteUrl: params.siteUrl,
        });
      }
      return verifyDocumentSignature(
        c as unknown as Record<string, unknown> & { proof?: SignatureProof },
        currentKey
      );
    });
    if (!nextCert) return false;
    currentKey = nextCert.newPublicKeyPem.trim();
    visited.add(currentKey);
    if (currentKey === targetKey) return true;
  }
  return false;
}

/**
 * Builds a W3C / ATProto compatible /.well-known/did.json document
 */
export function buildDidDocument(
  siteUrl: string,
  publicKeyPem: string,
  handle?: string,
  atprotoPdsUrl?: string,
  keyRotations?: KeyRotationEntry[],
  recoveryPolicy?: SocialRecoveryPolicy,
  x25519KeyAgreement?: { publicKeyPem: string; publicKeyBase64Url: string }
): DidDocument {
  const normalizedUrl = normalizeSiteUrl(siteUrl);
  const did = siteUrlToDidWeb(normalizedUrl);

  const services = [
    {
      id: '#webring',
      type: 'WebringProfileService',
      serviceEndpoint: `${normalizedUrl}/api/manifest.json`,
    },
  ];

  if (atprotoPdsUrl) {
    services.push({
      id: '#atproto_pds',
      type: 'AtprotoPersonalDataServer',
      serviceEndpoint: atprotoPdsUrl,
    });
  }

  return {
    '@context': [
      'https://www.w3.org/ns/did/v1',
      'https://w3id.org/security/suites/ed25519-2020/v1',
    ],
    id: did,
    alsoKnownAs: handle ? [`at://${handle}`, normalizedUrl] : [normalizedUrl],
    verificationMethod: [
      {
        id: `${did}#key-1`,
        type: 'Ed25519VerificationKey2020',
        controller: did,
        publicKeyPem,
      },
    ],
    ...(x25519KeyAgreement
      ? {
          keyAgreement: [
            {
              id: `${did}#key-agreement-1`,
              type: 'X25519KeyAgreementKey2020',
              controller: did,
              publicKeyPem: x25519KeyAgreement.publicKeyPem,
              publicKeyBase64Url: x25519KeyAgreement.publicKeyBase64Url,
            },
          ],
        }
      : {}),
    service: services,
    ...(recoveryPolicy ? { recoveryPolicy } : {}),
    ...(keyRotations && keyRotations.length > 0 ? { keyRotations } : {}),
  };
}

/**
 * Parses a custom `webring://interact?...` deep link URI into structured action parameters
 */
export interface WebringDeepLinkAction {
  action: 'post' | 'like' | 'share' | 'recommendation' | 'comment' | 'friend' | 'join-ring';
  targetUrl: string;
  title?: string;
  authorUrl?: string;
  authorName?: string;
  mediaUrl?: string;
  category?: string;
  tags?: string[];
  postLocation?: string;
  hubName?: string;
}

export function parseWebringUri(uri: string): WebringDeepLinkAction | null {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== 'webring:' && parsed.protocol !== 'circle:') return null;
    const actionParam = parsed.searchParams.get('action') || 'share';
    const action = (['post', 'like', 'share', 'recommendation', 'comment', 'friend', 'join-ring'].includes(actionParam)
      ? actionParam
      : 'share') as WebringDeepLinkAction['action'];
    const targetUrl = parsed.searchParams.get('targetUrl') || '';
    if (action !== 'post' && action !== 'share' && action !== 'recommendation' && !targetUrl) return null;

    const rawTags = parsed.searchParams.get('tags') || '';
    const tags = rawTags
      .split(',')
      .map((t) => t.trim().replace(/^#/, ''))
      .filter((t) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(t))
      .slice(0, 10);

    const rawLocation = (parsed.searchParams.get('location') || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100);
    const rawHubName = (parsed.searchParams.get('hub') || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100);

    return {
      action,
      targetUrl,
      title: parsed.searchParams.get('title') || undefined,
      authorUrl: parsed.searchParams.get('authorUrl') || undefined,
      authorName: parsed.searchParams.get('authorName') || undefined,
      // Only a web image (a link can't name a file on this computer, or a crafted media/ path)
      mediaUrl: /^https:\/\//i.test(parsed.searchParams.get('mediaUrl') || '') ? parsed.searchParams.get('mediaUrl')! : undefined,
      category: parsed.searchParams.get('category') || undefined,
      ...(tags.length ? { tags } : {}),
      ...(rawLocation ? { postLocation: rawLocation } : {}),
      ...(rawHubName ? { hubName: rawHubName } : {}),
    };
  } catch {
    return null;
  }
}

export function buildWebringUri(params: WebringDeepLinkAction): string {
  const search = new URLSearchParams();
  search.set('action', params.action);
  if (params.targetUrl) search.set('targetUrl', params.targetUrl);
  if (params.title) search.set('title', params.title);
  if (params.authorUrl) search.set('authorUrl', params.authorUrl);
  if (params.authorName) search.set('authorName', params.authorName);
  if (params.mediaUrl) search.set('mediaUrl', params.mediaUrl);
  if (params.category) search.set('category', params.category);
  if (params.tags && params.tags.length) search.set('tags', params.tags.join(','));
  if (params.postLocation) search.set('location', params.postLocation.slice(0, 100));
  if (params.hubName) search.set('hub', params.hubName.slice(0, 100));
  return `webring://interact?${search.toString()}`;
}

