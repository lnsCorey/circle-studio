#!/usr/bin/env node
/**
 * Builds a Developer ID-signed, notarized macOS app for direct download (outside the Mac App
 * Store): `npm run dist:mac:signed`. Testers open it with a double-click, the same as a public
 * release, and see no "damaged" or "unidentified developer" warnings.
 *
 * electron-builder.yml keeps `mac.identity: null` so anyone can build unsigned without
 * certificates. This script overrides that for one build only, and fails before packaging if the
 * certificate or notarization credentials are missing. Without this check, electron-builder
 * would quietly skip notarization and produce a build that Gatekeeper blocks on testers' Macs.
 *
 * Signing identity, in order:
 *   1. CSC_NAME, e.g. "Developer ID Application: Your Name (TEAMID)"
 *   2. the only "Developer ID Application" certificate in your login keychain
 *   (Set CSC_LINK + CSC_KEY_PASSWORD to sign from a .p12 file instead; CSC_NAME is then required.)
 *
 * Notarization credentials, any one of:
 *   - APPLE_KEYCHAIN_PROFILE (stored with `xcrun notarytool store-credentials`), recommended
 *   - APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID
 *   - APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER (App Store Connect API key)
 *
 * Extra arguments are passed to electron-builder, e.g. `npm run dist:mac:signed -- --arm64`.
 * Expects `npm run build` to have run first; the npm script does that.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const APP_NAME = 'Webring Studio';
const ID_PREFIX = 'Developer ID Application:';

function fail(message) {
  console.error(`\n✖ ${message}\n\nSee "macOS (Developer ID + Apple Notarization)" in BUILDING.md.\n`);
  process.exit(1);
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}

function findIdentity() {
  const fromEnv = process.env.CSC_NAME?.trim();
  if (fromEnv) {
    if (!fromEnv.startsWith(ID_PREFIX)) {
      fail(`CSC_NAME must name a "${ID_PREFIX} …" certificate (got "${fromEnv}").\n` +
        'Apple Development and Apple Distribution certificates cannot be notarized for direct download.');
    }
    return fromEnv;
  }
  if (process.env.CSC_LINK) {
    fail(`CSC_LINK is set, so also set CSC_NAME to the certificate's name ("${ID_PREFIX} Your Name (TEAMID)").`);
  }

  const result = run('security', ['find-identity', '-v', '-p', 'codesigning']);
  if (result.status !== 0) fail(`Could not list signing certificates: ${result.stderr.trim()}`);
  const names = [...new Set(
    [...result.stdout.matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((n) => n.startsWith(ID_PREFIX)),
  )];

  if (names.length === 1) return names[0];
  if (names.length === 0) {
    fail(`No "${ID_PREFIX}" certificate found in your keychain.\n` +
      'Create one at developer.apple.com → Certificates → "+" → Developer ID Application, then\n' +
      'double-click the downloaded .cer to install it (the private key must be on this Mac).');
  }
  fail(`Several "${ID_PREFIX}" certificates found. Choose one with CSC_NAME:\n  ${names.join('\n  ')}`);
}

function checkNotarizationCredentials() {
  const env = process.env;
  const has = (...keys) => keys.every((k) => env[k]?.trim());
  // Same order electron-builder uses when more than one set is present.
  if (has('APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID')) return 'Apple ID';
  if (has('APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER')) return 'App Store Connect API key';
  if (has('APPLE_KEYCHAIN_PROFILE')) return 'keychain profile';
  fail('No notarization credentials found. Set one of:\n' +
    '  APPLE_KEYCHAIN_PROFILE                                (recommended)\n' +
    '  APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID\n' +
    '  APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER');
}

/** Finds every packaged .app under release/ (one folder per architecture, e.g. mac-arm64/). */
function findBuiltApps() {
  const releaseDir = path.join(root, 'release');
  if (!existsSync(releaseDir)) return [];
  return readdirSync(releaseDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('mac'))
    .map((d) => path.join(releaseDir, d.name, `${APP_NAME}.app`))
    .filter((p) => existsSync(p));
}

/** Confirms each app is signed, notarized and stapled, as Gatekeeper on a tester's Mac will. */
function verify(appPath) {
  const label = path.relative(root, appPath);
  const checks = [
    ['code signature', 'codesign', ['--verify', '--deep', '--strict', appPath]],
    ['notarization ticket stapled', 'xcrun', ['stapler', 'validate', appPath]],
    ['Gatekeeper accepts', 'spctl', ['--assess', '--type', 'execute', '-vv', appPath]],
  ];
  for (const [name, command, args] of checks) {
    const result = run(command, args);
    if (result.status !== 0) {
      fail(`${label}: ${name} check failed.\n${(result.stderr || result.stdout).trim()}`);
    }
    console.log(`  ✓ ${label}: ${name}`);
  }
}

if (process.platform !== 'darwin') fail('Signed macOS builds can only be made on a Mac.');

const identity = findIdentity();
const credentials = checkNotarizationCredentials();
console.log(`Signing as:   ${identity}`);
console.log(`Notarizing with: ${credentials}\n`);

const started = Date.now();
const builder = run(
  'npx',
  [
    'electron-builder',
    '--mac',
    // electron-builder adds the "Developer ID Application:" prefix itself, so pass the name only.
    `-c.mac.identity=${identity.slice(ID_PREFIX.length).trim()}`,
    '-c.mac.hardenedRuntime=true',
    '-c.mac.entitlements=build/entitlements.mac.plist',
    '-c.mac.entitlementsInherit=build/entitlements.mac.plist',
    ...process.argv.slice(2),
  ],
  { cwd: root, stdio: 'inherit' },
);
if (builder.status !== 0) process.exit(builder.status ?? 1);

// Only check apps from this run, so a stale unsigned build in release/ is not mistaken for this one.
const apps = findBuiltApps().filter((p) => {
  const result = run('stat', ['-f', '%m', p]);
  return Number(result.stdout) * 1000 >= started - 1000;
});
if (apps.length === 0) fail('electron-builder finished, but no new .app was found under release/.');

console.log('\nVerifying:');
apps.forEach(verify);
console.log(`\n✔ Signed and notarized. Share the .dmg files in release/ with testers.\n`);
