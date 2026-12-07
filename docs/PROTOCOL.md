# Remote Camera Web3 3.2 signalling and media protocol

## Connection roles

- Android APK is the camera peer and owns the foreground capture service.
- Browser/PWA is a controller. Each successful pairing creates one controller ID.
- Ably Pub/Sub is the realtime socket transport for signalling and pre-connect commands.
- WebRTC DataChannel `remote-control` carries high-frequency controls, acknowledgements and telemetry after the peer connection is established.
- GAS authenticates pairing, issues short-lived Ably tokens and manages metadata/settings/history.
- Video and audio media use WebRTC directly or optional TURN relay. They are not sent through Ably or GAS.

## Channel isolation

For device ID `D` and controller ID `C`:

| Channel | Publisher | Subscriber | Use |
|---|---|---|---|
| `camera:D:from-controller` | Paired browser controllers | Android camera | Offers, ICE, hangup, commands, unpair |
| `camera:D:to-controller:C` | Android camera | Only controller C | Answer, ICE, errors, command acknowledgements |

GAS authenticates each caller and issues a five-minute Ably JWT. Controller JWT capabilities permit publishing to the shared device inbox and subscribing only to that controller's response channel. The Android JWT can subscribe to the device inbox and publish to the device's controller-response namespace. The raw Ably API key is stored only in Apps Script Script Properties.

Every accepted event is validated against the Ably-authenticated `clientId`, channel suffix, device ID, session ID, protocol version, timestamp, expiry and duplicate message ID. Messages expire after 30 seconds. GAS revokes controller records on unpair. Unused controller records are released after 30 minutes without authenticated activity/token refresh.

## Pairing

- QR and 8-digit code are one-use and valid for ten minutes.
- QR payload includes `pairId`, `token`, `deviceId`, `issuedAt`, and `expiresAt`.
- Pairing token hashes are stored in Sheets. Raw Ably API keys and TURN shared secrets are never stored there.
- The PWA removes the URL fragment after reading the QR payload.

## Envelope

Each Ably `signal` event contains:

```json
{
  "protocolVersion": 3,
  "messageId": "random-unique-id",
  "messageType": "offer | ice | command | hangup | unpair",
  "deviceId": "device-id",
  "sessionId": "unique-session-id",
  "senderId": "controller-id",
  "replyChannel": "camera:device-id:to-controller:controller-id",
  "timestamp": 0,
  "expiresAt": 0,
  "payload": {}
}
```

A realtime command payload is:

```json
{
  "requestId": "unique-request-id",
  "command": "location_once",
  "payload": {}
}
```

Android responds to the same session with `messageType: "ack"`, `requestId`, `ok`, and a short user-facing message. The browser resolves the matching pending command by request ID. Unknown commands are rejected.

## Message types

- `offer`: `payload.description = { type: "offer", sdp }`
- `answer`: `payload.description = { type: "answer", sdp }`
- `ice`: `payload.candidate` is an RTCIceCandidate JSON object
- `command`: a pre-connect operation; the Android allowlist validates supported command names
- `ack`: acknowledgement for a realtime command
- `hangup`: closes only the identified viewer session
- `unpair`: closes camera peer sessions and triggers cleanup after controller revocation
- `error`: `payload.reason` provides a short diagnostic message

Both peers publish the SDP offer/answer as soon as the local description is installed, then trickle ICE candidates as discovered. Either side can receive candidates before or after the remote description; candidates received early are queued until the description is ready.

## Media and relay policy

- Public STUN servers are always returned by GAS. Android retrieves ICE settings before subscribing to the Ably inbox, so an early first offer does not lose configured ICE servers.
- Optional TURN is configured only in Apps Script Script Properties: `TURN_URLS`, `TURN_SHARED_SECRET`, and optionally `TURN_CREDENTIAL_TTL_SECONDS`.
- TURN must support coturn REST / shared-secret authentication. GAS derives a time-limited username and HMAC-SHA1 credential for authenticated camera/controller clients. Shared secret is never delivered to clients.
- Without TURN, media attempts direct STUN ICE. A direct path cannot be guaranteed across all NAT/firewall combinations.
- Ably remains signalling only; it does not relay media.
- One independent PeerConnection is created per browser viewer, up to three viewers.
- Video/audio are never written to Google Sheets or uploaded to GAS.
- Received video is rendered at its natural intrinsic size where possible, and only reduced when it exceeds the available viewing area.

## Polling and traffic

- Before a DataChannel is open, ordinary camera commands use Ably realtime messages and receive Ably acknowledgements. They are not queued in GAS for the Android client to poll.
- After a DataChannel opens, controls and telemetry use the DataChannel.
- Android performs a low-rate GAS state/settings/revocation check, nominally once every 60 seconds, while no DataChannel is open. This is a fallback/state-sync check, not the realtime command path.
- While a DataChannel is open, telemetry is sent over that channel and GAS polling pauses.
- Location sampling remains opt-in and follows the configured interval.
