# Privacy Policy — Circle Studio

**Effective Date:** December 7, 2026  
**Publisher:** Corey Lines  
**Website:** https://studio.lines2code.com  
**Contact:** `corey@lines2code.com`

## Overview

Circle Studio is a local-first desktop application for creating and publishing personal websites, photo albums, and decentralized webring feeds. **We do not collect, sell, rent, or transmit your personal data to Corey Lines.**

For Apple App Store Privacy Nutrition Labels, Circle Studio's data practice is **Data Not Collected**.

## 1. Data Stored Locally on Your Device

All content you create or manage in Circle Studio is stored exclusively on your own computer:

- **Profile, posts, albums, friends, notes, and settings:** Stored in local SQLite database files inside your operating system's application data directory (or inside the macOS App Sandbox container).
- **Cryptographic keys and publishing credentials:** Ed25519 signing keys, GitHub tokens, SFTP/FTP passwords, and proxy credentials are encrypted using your operating system's native secure storage (macOS Keychain, Windows DPAPI, or Linux Secret Service) via Electron `safeStorage`.
- **Media files and backups:** Stored in local folders on your device that you control.

We have no servers that store your databases, keys, passwords, or private notes, and we cannot access or recover them for you.

## 2. Analytics, Telemetry, and Crash Reporting

Circle Studio **does not** include any built-in analytics, usage tracking, advertising SDKs, or automatic crash reporting. We do not track how you use the app.

## 3. User-Initiated Network Connections

Circle Studio only makes network connections when you explicitly configure or trigger a feature. In every case, data travels directly between your device and the third-party destination you chose:

- **Publishing your site:** Connecting to GitHub (via OAuth/API), an SFTP/FTP server, or a Community Relay you configure to upload your static site files.
- **Friend & webring crawling:** Fetching public JSON feeds, profiles, and media from the URLs of friends and webrings you choose to follow.
- **Webring Hubs (optional):** Registering your public site URL, searching directories, or syncing comments with third-party Webring Hub servers you opt into.
- **Federation (optional):** Cross-posting or pulling replies from Bluesky (ATProto) or Fediverse (ActivityPub) accounts you explicitly connect.
- **Local servers (loopback only):** The optional Local Preview Server and Local MCP (AI Agent) HTTP server bind strictly to `127.0.0.1` (your own machine) and are not exposed to the public internet.

Each third-party host, Hub, or federated service you connect to is governed by its own privacy policy.

## 4. Optional Static-Site Add-Ons (Google Analytics & AdSense)

Circle Studio includes optional configuration fields that let you embed Google Analytics (GA4) or Google AdSense into **your own exported static website**. These add-ons are disabled by default, are never loaded inside the Circle Studio desktop application itself, and only affect visitors to your independently hosted website if you choose to enable them.

## 5. Children's Privacy

Circle Studio does not knowingly collect personal information from anyone, including children under 13 (or the applicable age of digital consent in your jurisdiction).

## 6. Changes to This Policy

If we update this Privacy Policy, we will post the revised version at https://studio.lines2code.com/privacy.html and update the Effective Date above.

## 7. Contact

If you have questions about this Privacy Policy, please contact Corey Lines at `corey@lines2code.com`.

---

*Copyright © 2026 Corey Lines. All rights reserved.*
