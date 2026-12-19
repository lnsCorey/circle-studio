import * as crypto from 'crypto';
import { publicKeyFingerprint } from '../../src/shared/schema';

/**
 * Curated 512-word unambiguous English wordlist (9 bits per word).
 * 12 words = 108 bits entropy + memory-hard scrypt KDF; 24 words = 216 bits entropy.
 * Zero external dependencies so deterministic Ed25519 key derivation works identically
 * across Windows, macOS, and Linux in Node 24.
 */
export const RECOVERY_WORDLIST: readonly string[] = [
  'acorn', 'admire', 'agate', 'alder', 'alpine', 'amber', 'anchor', 'anise',
  'anvil', 'apron', 'arbor', 'archer', 'arctic', 'arrow', 'aspen', 'atlas',
  'attic', 'audio', 'aurora', 'autumn', 'avocado', 'badge', 'baker', 'bamboo',
  'banjo', 'banner', 'banyan', 'barley', 'barrel', 'basalt', 'basket', 'beacon',
  'beaver', 'belfry', 'berry', 'bison', 'blade', 'blossom', 'bobcat', 'bonfire',
  'border', 'boulder', 'branch', 'brass', 'breeze', 'bridge', 'bramble', 'brook',
  'bucket', 'buckle', 'buffalo', 'bugle', 'butter', 'button', 'cabin', 'cactus',
  'cairn', 'camper', 'candle', 'cannon', 'canoe', 'canopy', 'canyon', 'canvas',
  'caper', 'caravan', 'carbon', 'cardinal', 'carpet', 'carrot', 'carver', 'castle',
  'cedar', 'cellar', 'cello', 'chalet', 'chalk', 'chapel', 'charter', 'cherry',
  'chime', 'chisel', 'chorus', 'cider', 'cinder', 'cipher', 'citadel', 'citrus',
  'clarinet', 'clasp', 'cliff', 'cloak', 'clock', 'clover', 'cobalt', 'cobble',
  'cocoa', 'comet', 'compass', 'condor', 'conifer', 'copper', 'coral', 'cornet',
  'cosmos', 'cottage', 'cotton', 'cougar', 'cradle', 'crane', 'crater', 'crayon',
  'creek', 'crest', 'cricket', 'crimson', 'crocus', 'crown', 'crystal', 'curtain',
  'cushion', 'cypress', 'dagger', 'dahlia', 'daisy', 'dancer', 'dappled', 'dawn',
  'delta', 'denim', 'desert', 'dewdrop', 'dial', 'diamond', 'dipper', 'dolphin',
  'domino', 'dragon', 'drift', 'drizzle', 'drum', 'dune', 'dusk', 'eagle',
  'earl', 'earth', 'ebony', 'echo', 'eclipse', 'eddy', 'elder', 'ember',
  'emerald', 'engine', 'ermine', 'estuary', 'fable', 'falcon', 'feather', 'fennel',
  'fern', 'ferry', 'fiddle', 'field', 'figment', 'finch', 'firefly', 'fjord',
  'flannel', 'flint', 'flute', 'foghorn', 'forest', 'forge', 'fossil', 'fountain',
  'foxglove', 'frost', 'gable', 'galaxy', 'galleon', 'garden', 'garland', 'garnet',
  'gazebo', 'gecko', 'geyser', 'ginger', 'glacier', 'glade', 'glider', 'goblet',
  'gopher', 'gorge', 'granite', 'gravel', 'griffin', 'grotto', 'grove', 'guitar',
  'harbor', 'harmonica', 'harvest', 'haven', 'hawthorn', 'hazel', 'heather', 'helmet',
  'hemlock', 'heron', 'hickory', 'hilltop', 'hollow', 'honey', 'horizon', 'hornet',
  'husk', 'ibis', 'icicle', 'igloo', 'indigo', 'inlet', 'iris', 'ironwood',
  'island', 'ivory', 'jackal', 'jade', 'jaguar', 'jasmine', 'jasper', 'javelina',
  'jester', 'jigsaw', 'juniper', 'kayak', 'keel', 'kelp', 'kestrel', 'kettle',
  'keynote', 'kiln', 'kinglet', 'kipper', 'kite', 'knoll', 'koala', 'lagoon',
  'lantern', 'larch', 'lark', 'laurel', 'lava', 'lavender', 'ledge', 'lemon',
  'lemur', 'leopard', 'lichen', 'lilac', 'linden', 'linnet', 'lizard', 'locket',
  'locust', 'lodge', 'loom', 'lotus', 'lumber', 'lunar', 'lupine', 'lute',
  'lynx', 'lyric', 'magnet', 'magpie', 'mahogany', 'mallet', 'mammoth', 'mango',
  'manor', 'mantle', 'maple', 'marble', 'marigold', 'marina', 'marmot', 'marsh',
  'marten', 'meadow', 'medley', 'melon', 'mesa', 'meteor', 'mica', 'mill',
  'mimosa', 'minnow', 'mint', 'mirage', 'mirror', 'mitten', 'monarch', 'monolith',
  'monsoon', 'moose', 'morel', 'mosaic', 'moss', 'moth', 'mound', 'mulberry',
  'mural', 'musket', 'mustang', 'myrtle', 'narwhal', 'nebula', 'nectar', 'needle',
  'nettle', 'newt', 'nickel', 'nimbus', 'noodle', 'north', 'nutmeg', 'oakum',
  'oasis', 'obelisk', 'obsidian', 'ocelot', 'ochre', 'octave', 'olive', 'omega',
  'onyx', 'opal', 'oracle', 'orchard', 'orchid', 'oriole', 'osprey', 'otter',
  'outpost', 'owl', 'oyster', 'paddle', 'pagoda', 'palace', 'palette', 'pampas',
  'panda', 'panther', 'papaya', 'papyrus', 'parable', 'parcel', 'parlor', 'parrot',
  'parsley', 'pasture', 'patch', 'pebble', 'pecan', 'pelican', 'pendant', 'penguin',
  'peony', 'pepper', 'perch', 'peridot', 'petal', 'pewter', 'phantom', 'phoenix',
  'piccolo', 'picket', 'pigeon', 'pillar', 'pillow', 'pinecone', 'pinnacle', 'pioneer',
  'pipit', 'pistachio', 'pitcher', 'pivot', 'planet', 'plaza', 'plover', 'plume',
  'pocket', 'polaris', 'pollen', 'pomelo', 'poplar', 'poppy', 'porch', 'portal',
  'possum', 'pottery', 'prairie', 'prism', 'prowl', 'puffin', 'pulley', 'puma',
  'pumpkin', 'pyramid', 'quail', 'quarry', 'quartz', 'quasar', 'quince', 'quiver',
  'rabbit', 'raccoon', 'radish', 'rafter', 'rainbow', 'ramble', 'raptor', 'raven',
  'redwood', 'reef', 'relic', 'rhino', 'ribbon', 'ridge', 'ripple', 'river',
  'robin', 'rocket', 'rosemary', 'rowan', 'ruby', 'rudder', 'runway', 'russet',
  'saber', 'saffron', 'sage', 'sailor', 'salmon', 'salute', 'sandal', 'sapphire',
  'sardine', 'satchel', 'saturn', 'savanna', 'scarab', 'scepter', 'schooner', 'scroll',
  'sculpt', 'seabird', 'seaport', 'sequoia', 'serval', 'shadow', 'shale', 'shanty',
  'shell', 'shelter', 'sherbet', 'shield', 'shingle', 'shrimp', 'shuttle', 'sierra',
  'signal', 'silica', 'silver', 'siskin', 'sketch', 'skylark', 'slate', 'sledge',
  'sloop', 'smelt', 'snowdrop', 'socket', 'solstice', 'sonnet', 'sorrel', 'sparrow',
  'specter', 'spindle', 'spiral', 'spruce', 'squall', 'starling', 'steeple', 'steppe',
  'stirrup', 'stork', 'storm', 'stratum', 'summit', 'sundial', 'sunflower', 'swallow',
  'sycamore', 'symbol', 'tablet', 'taiga', 'talon', 'tamarind', 'tandem', 'tangerine',
  'tapestry', 'tarn', 'tartan', 'tavern', 'teak', 'tempest', 'temple', 'terrace',
  'thicket', 'thistle', 'thrush', 'thunder', 'thyme', 'tiger', 'timber', 'tinder',
  'tinsel', 'topaz', 'torch', 'torrent', 'tortoise', 'totem', 'toucan', 'tower',
  'trident', 'trillium', 'trinket', 'trolley', 'trowel', 'trumpet', 'tulip', 'tundra',
  'tunnel', 'turban', 'turret', 'turtle', 'tusk', 'twilight', 'umber', 'umbrella',
  'unicorn', 'upland', 'urchin', 'valley', 'valor', 'vanguard', 'vanilla', 'vapor',
  'vault', 'velvet', 'verbena', 'verdict', 'vermilion', 'vessel', 'vesper', 'vortex',
  'voyager', 'walnut', 'walrus', 'warbler', 'warden', 'watch', 'wattle', 'waver',
  'weasel', 'weather', 'weaver', 'wedge', 'wharf', 'whisper', 'whistle', 'wicker',
  'widget', 'wildcat', 'willow', 'windlass', 'window', 'wingtip', 'winter', 'wisteria',
  'wizard', 'wombat', 'woodland', 'wren', 'yarrow', 'yew', 'yonder', 'zephyr',
];

const WORD_SET = new Set(RECOVERY_WORDLIST);

/** RFC 8410 PKCS#8 ASN.1 DER header for a 32-byte raw Ed25519 private key seed. */
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SEED_KDF_SALT = 'webring-studio-ed25519-seed-v1';

export function normalizeRecoveryPhrase(phrase: string): string {
  return phrase
    .toLowerCase()
    .replace(/[^a-z\s]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function generateRecoveryPhrase(wordCount: 12 | 24 = 12): string {
  const count = wordCount === 24 ? 24 : 12;
  const words: string[] = [];
  for (let i = 0; i < count; i++) {
    words.push(RECOVERY_WORDLIST[crypto.randomInt(0, RECOVERY_WORDLIST.length)]);
  }
  return words.join(' ');
}

export function validateRecoveryPhrase(phrase: string): {
  valid: boolean;
  wordCount: number;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeRecoveryPhrase(phrase);
  if (!normalized) {
    return { valid: false, wordCount: 0, normalized: '', error: 'Enter your 12- or 24-word recovery phrase.' };
  }
  const words = normalized.split(' ');
  if (words.length !== 12 && words.length !== 24) {
    return {
      valid: false,
      wordCount: words.length,
      normalized,
      error: `Recovery phrase must be 12 or 24 words (got ${words.length}).`,
    };
  }
  const unknown = words.filter((w) => !WORD_SET.has(w));
  if (unknown.length > 0) {
    return {
      valid: false,
      wordCount: words.length,
      normalized,
      error: `Unrecognized word(s) in recovery phrase: ${unknown.slice(0, 4).join(', ')}. Recovery phrases must come from Webring Studio's 512-word generator (use "Generate & Rotate" rather than typing a custom quote or sentence).`,
    };
  }
  return { valid: true, wordCount: words.length, normalized };
}

/**
 * Deterministically derives a standard Ed25519 signing keypair from a 12- or 24-word
 * recovery phrase using scrypt (N=16384, r=8, p=1) and RFC 8410 PKCS#8 wrapping.
 */
export function deriveEd25519KeyPairFromPhrase(phrase: string): {
  publicKeyPem: string;
  privateKeyPem: string;
  publicKeyFingerprint: string;
} {
  const check = validateRecoveryPhrase(phrase);
  if (!check.valid) {
    throw new Error(check.error || 'Invalid recovery phrase.');
  }
  const seed32 = crypto.scryptSync(check.normalized, SEED_KDF_SALT, 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
  const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, seed32]);
  const privKey = crypto.createPrivateKey({ key: pkcs8Der, format: 'der', type: 'pkcs8' });
  const pubKey = crypto.createPublicKey(privKey);

  const privateKeyPem = privKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKeyPem = pubKey.export({ type: 'spki', format: 'pem' }).toString();
  return {
    publicKeyPem,
    privateKeyPem,
    publicKeyFingerprint: publicKeyFingerprint(publicKeyPem),
  };
}
