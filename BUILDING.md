# Building Webring Studio Executables

Webring Studio uses [`electron-builder`](https://www.electron.build/) configured in [electron-builder.yml](./electron-builder.yml) to produce desktop executables for **Windows**, **macOS**, and **Linux** (including **Arch Linux / Omarchy** and Debian/Ubuntu).

Builds are **unsigned by default** so anyone can compile an executable for their own machine without purchasing code-signing certificates.

---

## Prerequisites

- **Node.js 24** and `npm` (the repo includes `.nvmrc`; run `nvm use` if you use nvm)
- **Git**
- Install dependencies once:
  ```bash
  npm install
  ```

> **Host OS note:** Build each platform on its matching OS for best results:
> - Build **Windows** executables on Windows.
> - Build **macOS** `.dmg` / `.zip` bundles on macOS (Xcode Command Line Tools required).
> - Build **Linux** `.AppImage` / `.deb` / `.pacman` packages on Linux (or WSL2 on Windows).

---

## Quick Build Commands

All packaged artifacts are written to `release/` (gitignored).

| Command | Output in `release/` |
| --- | --- |
| `npm run dist` | Builds the default executable(s) for your current OS |
| `npm run pack:dir` | Builds an unpacked app folder (fast local smoke test, no installer) |
| `npm run dist:win` | Windows NSIS installer (`Webring Studio Setup *.exe`) + standalone portable (`Webring Studio-*-portable.exe`) |
| `npm run dist:mac` | macOS `.dmg` and `.zip` (`arm64` and `x64`) |
| `npm run dist:linux` | Linux `.AppImage`, `.deb` (Debian/Ubuntu), and `.pacman` (Arch Linux / Omarchy) |

---

## Platform-Specific Instructions

### Windows

```bash
npm run dist:win
```

Outputs in `release/`:
- `Webring Studio Setup <version>.exe` — standard installer (adds Start Menu & Desktop shortcuts and registers the `webring://` protocol).
- `Webring Studio-<version>-portable.exe` — single standalone executable you can run directly without installing.

**Running an unsigned Windows build:** Windows SmartScreen may show *"Windows protected your PC"*. Click **More info → Run anyway** (only for builds you created yourself or trust).

---

### macOS

```bash
npm run dist:mac
```

Outputs in `release/`:
- `Webring Studio-<version>-arm64.dmg` / `.zip` (Apple Silicon)
- `Webring Studio-<version>.dmg` / `.zip` (Intel x64)

To build only for your Mac's architecture (faster):
```bash
npm run build && npx electron-builder --mac --arm64   # Apple Silicon
npm run build && npx electron-builder --mac --x64     # Intel
```

**Running an unsigned macOS build:** macOS Gatekeeper blocks unsigned apps downloaded or copied across machines. If macOS says the app *"is damaged"* or *"cannot be opened"*, remove the quarantine attribute on your own local build:
```bash
xattr -cr "/Applications/Webring Studio.app"
```
(Or right-click the app in Finder → **Open**.)

**Sharing with other people:** build a signed and notarized app instead (`npm run dist:mac:signed`), so they don't need any of the above. See [macOS (Developer ID + Apple Notarization)](#macos-developer-id--apple-notarization).

---

### Linux (Ubuntu, Debian, Fedora, Arch & Omarchy)

```bash
npm run dist:linux
```

Outputs in `release/`:
- `Webring Studio-<version>.AppImage` — universal single-file executable (works on most distros, including **Omarchy**, Arch, Fedora, Ubuntu).
- `webring-studio_<version>_amd64.deb` — Debian / Ubuntu package (`sudo apt install ./release/webring-studio_*.deb`).
- `webring-studio-<version>.pacman` — native Arch Linux / **Omarchy** package (`sudo pacman -U ./release/webring-studio-*.pacman`).

#### Notes for Omarchy / Arch Linux (Hyprland / Wayland)

- **Installing the native package:**
  ```bash
  sudo pacman -U ./release/webring-studio-*.pacman
  ```
- **Or running the AppImage directly:**
  ```bash
  chmod +x ./release/Webring\ Studio-*.AppImage
  ./release/Webring\ Studio-*.AppImage
  ```
  If FUSE 2 isn't installed on Arch/Omarchy, either install `fuse2` or run with `--appimage-extract-and-run`.
- **Native Wayland (Hyprland):** Launch with Wayland auto-detection for crisp HiDPI scaling on Hyprland:
  ```bash
  ELECTRON_OZONE_PLATFORM_HINT=auto webring-studio
  ```
  *(You can also add `--ozone-platform-hint=auto` to `~/.config/electron-flags.conf`.)*
- **Keyring / Secret Service:** Studio encrypts your signing keys and publish credentials via `libsecret` (e.g. `gnome-keyring`). If your session has no Secret Service daemon running, Studio will notify you before saving any secrets.

---

## Optional: Code Signing & Notarization

Code signing is disabled in `electron-builder.yml` by default (`signExecutable: false` on Windows, `identity: null` on macOS) so local builds work out of the box while still embedding app icons and metadata.

If you have your own signing certificates and want to produce signed distributables:

### Windows (Authenticode)

1. Export your code-signing certificate as a `.pfx` / `.p12` file (or base64-encode it).
2. Set environment variables and override `signExecutable`:
   ```bash
   export CSC_LINK=/path/to/cert.p12
   export CSC_KEY_PASSWORD=your-cert-password
   npm run build && npx electron-builder --win -c.win.signExecutable=true
   ```

### macOS (Developer ID + Apple Notarization)

Use this to share the app with testers, or anyone else, outside the Mac App Store. A signed and notarized build opens with a double-click, exactly like a public release. The only prompt is macOS's standard one-time *"downloaded from the internet, are you sure you want to open it?"*, which every directly downloaded app gets. There are no "damaged" or "unidentified developer" warnings, and no `xattr` workaround is needed.

It needs a paid Apple Developer Program membership. It does not need App Store Connect, App Review, or TestFlight. (For the Mac App Store, see `npm run dist:mas` and `electron-builder.mas.yml` instead.)

**One-time setup**

1. **Create a Developer ID Application certificate.** At [developer.apple.com → Certificates](https://developer.apple.com/account/resources/certificates/list), click **+** and choose **Developer ID Application**. Create the certificate signing request with Keychain Access on the Mac you'll build on, then double-click the downloaded `.cer` to install it. Only the Account Holder can create this certificate.
   This is not the same as an *Apple Development* or *Apple Distribution* certificate; those cannot be notarized for direct download. Check that it's installed:
   ```bash
   security find-identity -v -p codesigning | grep "Developer ID Application"
   ```
2. **Store notarization credentials in your keychain.** Create an app-specific password at [account.apple.com](https://account.apple.com) → *Sign-In and Security → App-Specific Passwords*, and find your 10-character Team ID under *Membership details* at developer.apple.com. Then save them once, so no password ever sits in your shell history or environment:
   ```bash
   xcrun notarytool store-credentials webring-notary \
     --apple-id "you@example.com" --team-id "YOURTEAMID"
   # prompts for the app-specific password
   ```

**Each build**

```bash
APPLE_KEYCHAIN_PROFILE=webring-notary npm run dist:mac:signed
```

`scripts/dist-mac-signed.mjs`:
- **Checks before building.** It finds your Developer ID certificate and fails early if the certificate or notarization credentials are missing. Without this check, electron-builder would skip notarization and the build would be blocked on testers' Macs.
- **Signs and notarizes.** It signs with the hardened runtime and `build/entitlements.mac.plist`, then sends the app to Apple and staples the notarization ticket to it. Apple's step usually takes a few minutes.
- **Verifies the result** with `codesign`, `stapler` and `spctl`, the same Gatekeeper check a tester's Mac runs.

Share the `.dmg` files from `release/`: `-arm64.dmg` for Apple Silicon, and the plain `.dmg` for Intel. To build one architecture only, pass it through: `npm run dist:mac:signed -- --arm64`.

**Other ways to supply credentials**

| Setting | Use |
|---|---|
| `CSC_NAME` | Choose a certificate when several Developer ID certificates are installed, e.g. `"Developer ID Application: Your Name (YOURTEAMID)"`. |
| `CSC_LINK` + `CSC_KEY_PASSWORD` + `CSC_NAME` | Sign from an exported `.p12` file instead of the keychain (e.g. in CI). |
| `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID` | Notarize without a stored keychain profile. |
| `APPLE_API_KEY` + `APPLE_API_KEY_ID` + `APPLE_API_ISSUER` | Notarize with an App Store Connect API key (recommended for CI). |

**Entitlements.** `build/entitlements.mac.plist` grants only `com.apple.security.cs.allow-jit`, which Electron's JavaScript engine needs under the hardened runtime. Add an entitlement only when a feature needs it, and say why in the file. If the signed app quits right after launch, check *Console.app* for a code-signing or entitlement error.

**Updates.** Testers don't get updates automatically yet: send them the new `.dmg`, and dragging it into Applications replaces the old version. Their personas and data are kept, because they live outside the app bundle.

See the [electron-builder code signing documentation](https://www.electron.build/code-signing) for CI/CD workflows and hardware-token (EV) signing.

---

## Automated GitHub Pre-Release Builds

The [`.github/workflows/release-builds.yml`](./.github/workflows/release-builds.yml) workflow builds **macOS** (`arm64` + `x64`), **Windows** (NSIS + portable), and **Linux** (`.AppImage`, `.deb`, `.pacman`) packages on GitHub-hosted runners and attaches them plus `SHA256SUMS.txt` to a **Draft Pre-release**:

- **By tag:** Push a tag matching `v*` (for example `git tag v1.0.0-rc.2 && git push origin v1.0.0-rc.2`).
- **Manually:** Open **Actions → Cross-Platform Release Builds → Run workflow**, optionally enter a `release_tag` (such as `v1.0.0-rc.2`), and run from any branch.
- **Optional signing in CI:** Builds are unsigned by default. Adding `CSC_LINK` and `CSC_KEY_PASSWORD` (plus `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` for macOS) in **Repository Settings → Secrets and variables → Actions** automatically enables signing on subsequent runs.
