# Remote Camera Web3 3.3 Implementation / Release Plan

## Branch

Development: `feature/v3.0-ably-qr-p2p`
Pull request: #1 to `main`
Stable `main` remains untouched until Android/iPad real-device tests pass.

## Architecture

1. **Management:** GAS registers devices, validates pairing and revocation, issues five-minute scoped Ably JWTs, and stores metadata/history.
2. **Realtime signalling:** Ably carries SDP offers/answers, ICE candidates, hangup and unpair events only.
3. **Connected controls:** WebRTC DataChannel carries ordinary Android commands, request-correlated ACKs, and telemetry.
4. **Fallback state sync:** Android checks registration/pairing/revocation with GAS every 60 seconds only while no RTC DataChannel is open.
5. **Optional background alert:** Android Camera2 performs low-resolution local motion sampling while disconnected. It sends a generic Ably Push event through authenticated GAS; it never uploads the sample or media.
6. **Media:** WebRTC with STUN only. No TURN, SFU or media relay is configured.

## Feature baseline

- QR / 8-digit pairing, one-use, ten-minute expiry.
- Live video, original-size priority, fit-to-area downscaling, camera selection, torch, zoom and audio/PTT.
- Two microphone presets rather than multiple advanced audio sliders.
- RTC DataChannel control and ACK with timeout; no Ably command channel / no GAS command queue.
- Optional local motion detection while waiting; Ably Push notifications; no image or media storage.
- PWA full-screen fallback for Safari, local settings restore and automatic reconnect with capped backoff.
- Android monthly application traffic accounting and per-session traffic display.
- Android wall-clock schedule in HH:mm:ss, next-day handling, immediate start and notification stop action.
- Up to three independent browser viewers.

## Validation gates

1. Web JavaScript syntax + contract tests + DOM ID integrity.
2. Kotlin compile and Debug APK artifact.
3. QR pairing and same-Wi-Fi video/audio/PTT/camera/torch/diagnostics.
4. DataChannel ACK correlation and no command use via Ably/GAS.
5. Motion sampler starts only in idle paired state and stops before RTC camera opens.
6. Push activation on iPadOS home-screen PWA and browser notification delivery.
7. Android notification stop action and scheduled start/end tests.
8. Wi-Fi versus cellular and independent network tests, including long-run/battery behaviour.

A green CI result does not replace physical device tests. A direct STUN-only WebRTC path cannot be guaranteed through every carrier NAT or firewall.

## Release gates

- Confirm current Android, iPad Safari, PWA background notifications, long-running foreground service, and separate-network connectivity on physical devices.
- Configure Ably Push channel rules in the Dashboard.
- Deploy updated GAS source and confirm health/database schema.
- Produce a signed Release APK using a persistent keystore stored in GitHub Actions Secrets.
- Complete privacy, security, load and commercial-service reviews before public rollout.
