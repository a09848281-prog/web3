# Remote Camera Web3 3.5.0 Implementation / Release Plan

## Branches

Development: `feature/v3.5.0-commercial-hardening`
PR: [#3 — v3.5.0 stability and commercial hardening](https://github.com/a09848281-prog/web3/pull/3)
Reference only: `web2` (read-only; do not modify).

The stable `main` branch remains unchanged until code review, CI, and device testing are complete.

## Architecture

1. **Trusted pairing/bootstrap:** GAS validates one-use pairing and issues narrowly scoped five-minute Ably JWTs. The Ably API Key secret never enters the browser or APK.
2. **Realtime signalling:** Ably Pub/Sub carries SDP offers/answers, trickled ICE, pairing confirmation, hangup, and unpair.
3. **Connected controls:** WebRTC DataChannel carries live camera/torch/audio/quality controls, ACKs, viewer platform identity, and telemetry.
4. **Fallback state sync:** Android checks registration/pairing/revocation with GAS only while no RTC DataChannel is open; pairing wait uses a shorter bounded polling interval.
5. **Media and security:** WebRTC media uses DTLS-SRTP and DataChannel uses DTLS; WebRTC direct ICE uses STUN only. No TURN, SFU, or media relay is configured.
6. **Notifications:** PWA Web Push and Android waiting Push detection remain removed. Android's foreground-service notification remains so the user can stop camera/microphone service.

## v3.5.0 changes

- Improve torch selection by trying a separate compatible rear flash module before the active camera.
- Recreate the Camera2 capturer after lock-screen / biometric interruptions and retry camera recovery.
- Detect Android Wi-Fi/mobile network path changes and tell the PWA over Ably to reconnect sooner.
- Keep the foreground service independent of Activity recreation and distinguish paired-idle from active RTC state.
- Acknowledge Web pairing immediately over Ably; keep GAS as fallback/revocation authority.
- Add one-use pairing-code expiry choices: 10 minutes, 1 hour, 24 hours, or unlimited. The code renews only after GAS reports expiry; it is never reusable.
- Remove fixed capture-aspect-ratio choices. Choose from each camera's supported output sizes and keep the source frame intact.
- Route Web microphone audio to Android's speaker and apply the Web volume control during dragging as well as on save.
- Align Web / GAS / APK version markers at 3.5.0, reduce stale PWA cache effects, and load bookmarklet code from one tracked source.
- Improve white UI styling with additional restrained color accents while retaining the large live-view panel.

## Validation gates

1. Browser script syntax check and all Node contract tests.
2. Kotlin compile and Debug APK artifact.
3. Same-network pair by QR and numeric code; verify Android pair-state updates immediately.
4. All pairing expiry modes including unlimited; verify one-time consumption and no early refresh.
5. Video frame aspect preservation, widest rear camera, camera switches, and repeated torch on/off during live capture.
6. Bidirectional audio, PTT, and Android speaker slider at 0 / 25 / 50 / 75 / 100%.
7. Lock / face unlock / unlock while streaming; repeated APK open / close while streaming.
8. Wi-Fi ↔ mobile transitions in both directions; repeat for extended sessions.
9. PWA iPad Safari fullscreen, bookmarklet on permissive and restrictive host pages, PWA update/cache behavior.
10. Foreground notification stop; long-run, battery, thermal, and permission-revocation tests.

A green CI run proves source checks and compilation only. It does not replace Galaxy A22 / Android 13 / iPad Safari / cross-network real-device testing.

## Commercial release gates

- Complete and record real-device tests.
- Deploy and verify matching GAS 3.5.0 and GitHub Pages assets.
- Produce a signed Release APK with a persistent keystore stored in GitHub Actions Secrets. Debug APK is not a commercial release artifact.
- Complete privacy, security, reliability, capacity, accessibility, support, and incident-response reviews.
