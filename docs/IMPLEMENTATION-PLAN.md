# Remote Camera Web3 3.2 Implementation / Release Plan

## Current branch status

Development branch: `feature/v3.0-ably-qr-p2p`. This branch contains the v3 Web/PWA + Kotlin Android implementation, Ably realtime signalling, WebRTC media, GAS/Sheets management, optional coturn REST credentials, compact Android time scheduler, and a commercial white/blue PWA theme.

Automated checks and Android APK build are run on GitHub Actions for each commit. Do not treat a green CI result as proof of actual camera, microphone, QR camera, NAT traversal, or background-service behavior.

## Architecture

1. **Control plane**
   - GAS: device bootstrap, one-time pairing issue/claim, controller revocation, short-lived Ably token, persisted settings/location/motion metadata.
   - Ably Pub/Sub: websocket-based realtime signalling and pre-connect commands with requestId/sessionId correlation and ACK.
   - Android fallback sync: low-rate GAS state/settings/revocation check while no DataChannel is open (default 60s).
2. **Connected media and controls**
   - WebRTC: video/audio P2P, trickle ICE and separate peer connection per viewer.
   - Optional TURN: coturn REST credentials generated inside GAS from Script Properties. No static TURN secret embedded in APK or PWA.
   - DataChannel: high-frequency commands and telemetry after connection.
3. **Apps**
   - Android Kotlin APK + foreground service.
   - Browser Web/PWA, installable; iPad Safari and Windows Chrome are target clients.
   - Bookmarklet opens the PWA in a floating panel.

## Feature baseline

- QR / 8-digit pairing, one-use, 10-minute expiry.
- Live video, original-size presentation without upscaling, fit-to-area downscaling, aspect ratio and zoom.
- Quality/FPS/data modes, camera selection, torch, two-way audio, PTT, mute and volume.
- Motion detection, location/map/history, network diagnostics and traffic/RTC telemetry.
- Up to three independent browser viewers.
- Android scheduler: wall-clock start/end in HH:mm:ss, next-day handling, immediate start, end cutoff.
- Compact Android UI and grouped Web dashboard controls.

## Validation phases

1. Web syntax, contract tests, DOM ID integrity, config and security-policy tests.
2. Kotlin compile + debug APK build.
3. Same-Wi-Fi pairing, video, audio, PTT, camera, torch, diagnostics, pre-connect Ably command/ACK, and disconnect.
4. iPad Safari / home-screen PWA QR permission and scanner behavior.
5. Android start/end scheduling including seconds, next-day reservations, and cancellation.
6. Cross-network: Wi-Fi / cellular / separate cellular networks, with TURN unset and configured.
7. Three viewers, long-running sessions, reconnect, screen lock and Android power-management behavior.

## Release gates

- CI success is build/syntax/test evidence only.
- Real A22 / iPad / PC validation is required before merging to `main`.
- TURN/SFU are optional. Without TURN, some NAT/firewall combinations fail by design.
- Before commercial distribution, complete security review, privacy/terms review, load/cost review, signed Release APK, support/update policy and incident process.
