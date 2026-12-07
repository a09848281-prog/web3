# Remote Camera Web3 v3.0

Android native camera + Web/PWA viewer, built as a separate successor to `web2`.

> Development status: integrated v3.0 candidate. CI passes and an APK artifact has been generated; GAS configuration and physical-device connectivity tests remain.

## Architecture target

- Android: Kotlin APK + Foreground Service. Application ID is `jp.a09848281.remotecamera.web3`, so it installs side by side with the stable `jp.a09848281.remotecamera` build.
- Viewer: HTML/CSS/JavaScript, responsive Web/PWA
- Signaling: Ably Pub/Sub (short-lived token issued by GAS)
- Media: WebRTC P2P with STUN + ICE only
- Post-connect control: WebRTC DataChannel
- Administration: Google Apps Script + Google Sheets (metadata only)
- Hosting: GitHub Pages; APK: GitHub Actions artifact

### Explicit exclusions
TURN, SFU, media relays, Firebase/FCM, VPS, custom Socket.IO server, and media storage in Sheets are not used.

Direct P2P cannot traverse every NAT/firewall. When ICE cannot establish a direct path, the client must explain the failure; it must not silently relay media.

## Start here

1. Read [the v3.0 build plan](docs/IMPLEMENTATION-PLAN.md) and [the signalling protocol](docs/PROTOCOL.md).
2. Read [Ably + GAS setup](docs/SETUP.md).
3. Configure only public deployment settings in `config.json`. Never commit an Ably API secret, device secret, or controller token.
4. Build the Web app locally with a static HTTP server or publish via GitHub Pages.
5. Build the APK with the GitHub Actions workflow.

## Important behavior

- QR pairing tokens are one-time and expire after 2 minutes. Web3 stores controller credentials under separate local-storage keys; pair the browser again after moving from Web2.
- The web bookmarklet opens the PWA in a draggable, resizable floating panel. `Esc` closes it.
- Android schedule settings use seconds for the start delay and run duration. Android background-start restrictions still apply; do not promise exact execution after force-stop, reboot, or OS restrictions.
- The Android foreground service must expose a persistent stop notification.
- Media (video/audio/stills) is never uploaded to GAS or Sheets.

## Repository policy

The old `web2` repository is unchanged and remains reference-only. This repository is independent. Develop on `feature/v3.0-ably-qr-p2p`; keep `main` as the protected integration branch.
