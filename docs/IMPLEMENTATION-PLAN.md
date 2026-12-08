# Remote Camera Web3 3.4 Implementation / Release Plan

## Branches

Development: `feature/v3.4.0-web2-parity`
Base: `feature/v3.0-ably-qr-p2p`
Reference only: `web2` branch `stability/v4.5.1-parity-audit`

The Web2 repository is read-only reference material. The stable `main` branch is not modified or merged by this work.

## Architecture

1. **Trusted pairing/bootstrap:** GAS validates one-use pairing and issues five-minute, narrowly scoped Ably JWTs. The Ably API Key secret never enters the browser or APK.
2. **Realtime signalling:** Ably Pub/Sub over its managed WebSocket transport carries SDP offers/answers, trickled ICE, hangup and unpair.
3. **Connected controls:** WebRTC DataChannel carries all live Android commands, ACKs, viewer platform identity, and telemetry. Connected settings are applied over DataChannel before background persistence.
4. **Fallback state sync:** Android checks registration/pairing/revocation with GAS nominally every 60 seconds only while no RTC DataChannel is open.
5. **Media:** WebRTC + STUN only. No TURN, SFU or media relay is configured.
6. **Notifications:** PWA Web Push controls and Android waiting Push detection are removed. Android's foreground-service system notification remains so the user can stop the camera/microphone service.

## v3.4 feature changes

- Remove redundant per-connect GAS ICE config request; initialize PWA ICE servers from validated public STUN config.
- PWA redesigned around a larger live view. The complete decoded frame is displayed with `object-fit: contain`; it is never cropped with `cover`.
- Fullscreen mode has a visible in-view exit action for API/CSS fallback and explicit Safari state handling.
- PWA announces viewer platform on DataChannel; Android displays the connected/last viewer label.
- Network online/offline and browser connection-change events trigger automatic RTC recovery.
- Android chooses the rear camera with the widest estimated horizontal field of view first.
- Torch selection prefers the active compatible rear camera, falls back to another flash-capable rear camera, and returns an explanatory error on hardware failure.
- Data mode options explain actual encoder bitrate/FPS caps; monthly app traffic is shown separately.
- Android "wait now" starts with no schedule and no automatic stop. Scheduled start/end use a time picker instead of manual numeric entry.
- Android UI refreshed with clearer status, pairing/viewer, and scheduling cards.
- PWA Push settings and waiting Push camera activity are removed.

## Validation gates

1. `node --check app.js` and Node contract tests, including unique DOM IDs and no dangling JS element references.
2. Kotlin compile and Debug APK artifact.
3. Same-network pair, video/audio/PTT/camera/torch/diagnostics tests.
4. DataChannel ACK correlation, viewer-info report, live-setting application before GAS persistence.
5. Fullscreen enter/exit on iPad Safari and PC browser; verify the full frame is not cropped.
6. Android no-schedule wait start, TimePicker schedule, next-day rollover, foreground-notification stop.
7. Wi-Fi to cellular and reconnect tests; repeated interruptions and long-run/battery/thermal tests.
8. STUN-only direct connectivity on different networks. Failures must be recorded instead of silently claiming universal reachability.

A green CI result proves source checks and compilation only. It does not replace Galaxy A22 / iPad Safari / cross-network real-device testing.

## Release gates

- Complete real-device camera, audio, torch, fullscreen, data-mode and network-switch tests.
- Verify the active GAS deployment still issues valid scoped Ably JWTs and pairing revocation remains authoritative.
- Produce a signed Release APK with a persistent keystore stored in GitHub Actions Secrets. Debug APKs from separate Actions runs may have different debug signatures.
- Complete privacy, security, reliability, capacity and commercial-service reviews before a public production launch.
