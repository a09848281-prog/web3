# v3.0 Implementation Plan

## Current branch status

This branch is the initial v3 foundation. The web viewer shell, QR fragment parser, scanner fallback, Ably device SDK entry point, WebRTC offer creation, post-connect DataChannel command layer, PWA shell, and bookmarklet overlay are scaffolded. They are not yet end-to-end verified.

## Delivery phases

1. **Protocol and security**
   - Finalize message envelope and channel naming.
   - Implement pair issue/claim, token expiry, one-time use, controller revocation, rate limits.
   - Issue per-device Ably JWTs with narrow capability and stable clientId.
2. **Android signaling**
   - Integrate MAU-compatible Ably Pub/Sub Android device SDK (Java 2.x+).
   - Add QR generation and pairing issue flow.
   - Implement Offer/Answer/ICE state machine and per-viewer PeerConnection isolation.
3. **Media and control**
   - P2P video/audio, PTT, ACK, command schema, reconnect and stats.
   - Reject stale sessions and replayed messages.
4. **Foreground scheduling**
   - Seconds-based delayed start and run-duration cutoff.
   - Persist schedule state and report Android OS limits. Do not bypass background-start restrictions.
5. **Feature migration**
   - Migrate v3.5–v4.5.1 controls, map, location, motion detection, history and traffic stats.
6. **Quality**
   - Automated protocol tests, Gradle build, 50 connect/disconnect cycles, A22/iPad/PC device verification.
7. **Release**
   - Security review, privacy/terms, cost/terms review, signed release APK, Pages rollout.

## Acceptance gates

- CI green is build/syntax evidence only.
- Pairing, actual ICE connectivity, Android foreground behavior, and iPad camera behavior require device tests.
- With TURN/SFU disabled, some NAT/firewall combinations will fail by design.
