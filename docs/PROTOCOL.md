# Remote Camera Web3 3.3 Signalling / Media Protocol

## Roles

- Android APK is the camera peer and owns the foreground monitoring service.
- Browser/PWA is a controller. Pairing creates a controller ID.
- Ably Pub/Sub transports offer / answer / ICE / hangup / unpair signalling.
- WebRTC DataChannel `remote-control` transports ordinary commands, correlated ACKs and telemetry after the peer connection is established. PWA settings are persisted through GAS and local browser storage; applying them to Android is performed only by DataChannel.
- GAS authenticates pairing, issues short-lived Ably tokens, manages metadata and sends motion push notifications.
- Video and audio use WebRTC ICE direct connectivity with STUN only. No TURN/SFU relay is configured.

## Channel isolation

| Channel | Publisher | Subscriber | Use |
|---|---|---|---|
| `camera:D:from-controller` | paired browser | Android camera | offer, ICE, hangup, unpair |
| `camera:D:to-controller:C` | Android camera / GAS Push REST | controller C | answer, ICE, errors, motion Push |

GAS issues a five-minute JWT. The controller can publish to its device inbox and subscribe to its own response channel. Its response channel also grants `push-subscribe` so that the browser can register for Ably Push. Android can subscribe to the device inbox and publish only to the device's controller-response namespace.

## Event model

Ably carries only session events:

- `offer`, `ice`, `answer`, `error`, `hangup`, `unpair`

The ordinary Android command allowlist is carried only inside DataChannel `remote-control` messages. Each command contains a random `requestId`; Android returns an `ack` with the same ID and an `ok` flag. The PWA rejects outstanding promises when the DataChannel closes or its response timeout expires.

GAS `device_poll` is not used to deliver ordinary commands. It remains a low-rate registration, pairing-state and revocation fallback while no DataChannel is open. It is paused while RTC DataChannel is open.

## Pairing

- QR and 8-digit pairing codes are one-use, valid for ten minutes.
- QR payload contains `pairId`, `token`, `deviceId`, `issuedAt`, and `expiresAt`.
- Pairing hashes and controller-token hashes are stored in Sheets.
- Ably API key secret stays in GAS Script Properties.

## Motion Push

The Android foreground monitor may optionally run a low-resolution Camera2 sampler while no WebRTC viewer is connected. The sampler compares a 32x18 luma sample locally and retains no image file. The detector is stopped before the WebRTC camera session starts and restarted only after the final RTC viewer is gone.

When motion is detected, Android calls authenticated GAS `push_motion`. GAS rate-limits the device event, enumerates active paired controllers, and publishes a small Ably message with a generic notification body to each controller's response channel. The notification includes no image, video, audio or location content.

The browser activates Web Push using the Ably device SDK Push plugin and subscribes the controller client to its response channel. The service worker displays the notification and focuses/opens the PWA when tapped. Ably Push channel rules must be enabled in the Dashboard.

## Media transport

The ICE server list is STUN-only. Ably and GAS never carry video/audio RTP. Networks whose NAT/firewall policy prevents a direct ICE path may fail to connect in this TURN-free version.

## Time and cleanup

- Ably signalling envelopes have protocolVersion 3, message ID, session ID, timestamp and an expiry window.
- Controller revocation remains authoritative in GAS.
- Android foreground notification includes an explicit stop action.
- Android schedule uses local wall-clock `HH:mm:ss` values, including next-day rollover.
