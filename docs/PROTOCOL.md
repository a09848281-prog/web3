# Remote Camera Web3 3.6 — Signalling / Media Protocol

## Components and responsibilities

- Android APK is the camera peer and owns the foreground monitoring service.
- Browser/PWA is the controller. QR or the 8-digit code creates a one-use pairing relationship.
- GAS is the trusted management plane: device registration, one-use pairing claim/revocation, five-minute scoped Ably token issuance, settings/history persistence, and low-rate registration-state fallback.
- Ably Pub/Sub is the WebSocket-based realtime signalling plane: offer / answer / ICE / hangup / unpair.
- WebRTC DataChannel `remote-control` is the connected control plane: camera/torch/audio/settings/location commands, request-correlated ACKs, telemetry, and the `viewer_info` device label.
- Video/audio use WebRTC DTLS-SRTP and DataChannel uses DTLS. The clients reject SDP without a DTLS certificate fingerprint. Ably/GAS use TLS/HTTPS. Media remains peer-to-peer with STUN only; no TURN/SFU/media relay is configured.

## Why GAS still exists

The PWA does not make a new GAS ICE-configuration request for every RTC connect. STUN servers are read from the public `config.json`, and SDP/ICE signalling travels over the already-connected Ably Pub/Sub socket.

GAS is retained only where a trusted server is needed: validating one-time pairing codes, issuing scoped Ably JWTs without exposing the API Key secret, persisting metadata/settings, and checking registration/revocation state while RTC is not connected. Do not put an Ably API Key secret into browser JavaScript or the APK.

## Channel isolation

| Channel | Publisher | Subscriber | Use |
|---|---|---|---|
| `camera:D:from-controller` | paired browser | Android camera | offer, ICE, hangup, unpair |
| `camera:D:to-controller:C` | Android camera | controller C | answer, ICE, errors |

GAS issues a five-minute JWT. The controller can publish to its paired device inbox and subscribe only to its own response channel. Push-specific `push-subscribe` capability is no longer requested. API Key secret stays in GAS Script Properties.

## Event and command model

Ably carries session events only:

- `offer`, `ice`, `answer`, `error`, `hangup`, `unpair`

After the RTC DataChannel opens, the controller sends:

- `camera`, `torch`, `volume`, `quality`, `settings_update`, `diagnostics`, `location_once`, `disconnect`
- `viewer_info` reports a short, non-sensitive viewer platform label such as iPad or Windows PC.

Each DataChannel command contains a random `requestId`; Android returns an `ack` with the same ID and an `ok` flag. The PWA applies connected settings through DataChannel first, then persists settings asynchronously. If RTC is not connected, the PWA saves local/server settings for the next connection.

GAS `device_poll` does not deliver commands. It remains a low-rate registration/pairing/revocation fallback (nominally 60 seconds) while no DataChannel is open. It pauses while RTC DataChannel is open. Ably SDK reconnection and PWA network-change recovery handle realtime signalling reconnects.

## Pairing

- QR and 8-digit pairing codes are one-use. Android selects 10 minutes, 1 hour, 24 hours, or unlimited (`expiresAt=0`, explicit `expiryMode=unlimited`). Unlimited means no time expiry until consumed or replaced; it does not make the code reusable.
- QR payload contains `pairId`, `token`, `deviceId`, `issuedAt`, `expiresAt`, and `expiryMode`.
- Pairing and controller-token hashes are stored in Sheets.
- After successful claim, the same HTTPS response contains the scoped five-minute Ably JWT. The PWA keeps it in memory only (never localStorage) and immediately opens the Ably WebSocket for SDP/ICE. Later token refresh still uses the authenticated GAS token endpoint. This removes a second GAS round-trip from first pairing without exposing the API Key secret.
- Ably API Key secret is never shipped to the PWA/APK.

## Video, camera and bandwidth

- PWA displays the full received frame with `object-fit: contain`; no `cover` crop mode is used.
- Android Camera2 characteristics estimate horizontal field of view and offer the widest rear lens first. Capture dimensions use the active lens's supported SurfaceTexture sizes, preserving its output ratio instead of forcing 16:9.
- Torch tries a compatible rear flash module other than the active camera first, then the active camera as a last resort. Some Camera2 HALs still prohibit torch while that camera is streaming.
- Data mode caps the encoder: `ultra` ≈350 kbps / max 10 FPS, `save` ≈650 kbps / max 15 FPS, `standard` uses the resolution profile, `high` raises target bitrate by up to 25%, and `auto` is adaptive / capped around 1.2 Mbps and 20 FPS. These are encoder targets, not guaranteed carrier-billed byte counts.
- Monthly Android app traffic is based on the app UID's `TrafficStats` counters. It is app traffic, not a complete measurement of all device or carrier usage.

## Media transport and network limits

ICE server list is STUN-only. Ably and GAS never carry video/audio RTP. Networks whose NAT/firewall policy prevents a direct ICE path may fail to connect in this TURN-free version. IPv6 can improve direct reachability when available on both peers, but cannot defeat every firewall or carrier policy.

When Android network transport changes, the foreground service sends a session-scoped Ably `network_changed` event; the PWA reconnects quickly. The PWA also watches online/offline and Network Information API events. Retries use short exponential backoff. A successful callback cannot guarantee a direct path under symmetric CGNAT or UDP-blocking firewalls.

## Time, viewer status and cleanup

- Android wait mode can start immediately with no schedule and no automatic end time (`runDurationSeconds=0`).
- Scheduled times use local `HH:mm` values selected with Android's TimePickerDialog. Previously saved `HH:mm:ss` values remain readable.
- Android receives `viewer_info` over DataChannel and displays the last connected viewer type/name.
- Android foreground notification has an explicit stop action. This Android system notification is required for foreground camera/microphone service; PWA Web Push has been removed.
- Controller revocation remains authoritative in GAS.


## v3.6 controller management and QR links

- Android pairing QR encodes an HTTPS PWA URL with a `?pair=` payload. A standard camera app opens the site; the PWA consumes the one-use pairing payload on page load. Legacy `#pair=` links remain accepted.
- Android can list paired browser controllers using its device secret, block a controller, and unblock it later. Blocked controller tokens are rejected by GAS. When the camera service is online, Android also publishes a scoped `blocked` event and closes that viewer's RTC session.
- The Controllers sheet adds a trailing `controllerName` column. Running `setupDatabase()` adds the new header without clearing existing rows.
- The 3-slot indicator counts active paired controller records, not currently open video streams. Active records with no authenticated activity for 30 minutes are automatically expired. Blocked entries do not consume a slot.
- Android QR sharing exports the QR image through Android's share sheet. The QR contains a one-use pairing token and should only be shared with intended viewers.
- Scheduled start/end is managed by the Android foreground service rather than the Activity coroutine. The service persists the scheduled start and end deadline across Activity recreation and attempts to resume after a normal process restart. Android force-stop still cancels service execution.
