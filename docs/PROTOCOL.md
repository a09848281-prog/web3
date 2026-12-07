# Remote Camera Web3 3.1 signalling and media protocol

## Connection roles

- Android APK is the camera peer and owns the foreground capture service.
- Browser/PWA is a controller. Each successful pairing creates one controller ID.
- Ably Pub/Sub carries signalling messages only. Video, microphone audio and still-image previews do not pass through Ably or GAS.
- WebRTC DataChannel `remote-control` carries live controls, acknowledgements and telemetry after the peer connection is established.
- Google Apps Script authenticates pairings and issues short-lived Ably and optional TURN credentials.

## Channel isolation

For device ID `D` and controller ID `C`:

| Channel | Publisher | Subscriber | Use |
|---|---|---|---|
| `camera:D:from-controller` | Paired browser controllers | Android camera | Web offer, ICE, hangup |
| `camera:D:to-controller:C` | Android camera | Only controller C | Answer, ICE, errors |

GAS authenticates each caller and issues a five-minute Ably JWT. Controller JWT capabilities permit publishing to the shared device inbox and subscribing only to that controller's own response channel. The Android JWT can subscribe to the device inbox and publish to the device's controller-response namespace. The raw Ably API key is stored only in Apps Script Script Properties.

The Android peer checks the Ably-authenticated `clientId`, the reply-channel suffix, the device ID, session ID, protocol version, timestamp, expiry and duplicate message ID before accepting a signal. GAS revokes controller records on unpair. Unused controller records are released after 30 minutes without an authenticated activity/token refresh.

## Pairing

- QR and 8-digit code are one-use and valid for ten minutes.
- QR payload includes `pairId`, `token`, `deviceId`, `issuedAt`, and `expiresAt`.
- Pairing token hashes are stored in Sheets; raw Ably API keys and TURN shared secrets are never stored there.
- The PWA removes the URL fragment after reading the QR payload.

## Envelope

Each `signal` event contains:

```json
{
  "protocolVersion": 3,
  "messageId": "random-unique-id",
  "messageType": "offer",
  "deviceId": "device-id",
  "sessionId": "rtc-session-id",
  "senderId": "controller-id",
  "replyChannel": "camera:device-id:to-controller:controller-id",
  "timestamp": 0,
  "expiresAt": 0,
  "payload": {}
}
```

Signals expire after 30 seconds. Ably JWTs are valid for five minutes and are refreshed through GAS as required.

## Message types

- `offer`: `payload.description = { type: "offer", sdp }`
- `answer`: `payload.description = { type: "answer", sdp }`
- `ice`: `payload.candidate` is an RTCIceCandidate JSON object
- `hangup`: closes only the identified viewer session
- `error`: `payload.reason` provides a short diagnostic message

Both peers publish the SDP offer/answer as soon as the local description is installed, then trickle ICE candidates as they are discovered. Either side can receive candidates before or after the remote description is installed; candidates received early are queued until the description is ready.

## Media and relay policy

- Public STUN servers are always returned by GAS.
- Optional TURN is configured only in Apps Script Script Properties: `TURN_URLS`, `TURN_SHARED_SECRET`, and optionally `TURN_CREDENTIAL_TTL_SECONDS`.
- The TURN server must support coturn REST / shared-secret authentication. GAS derives a time-limited username and HMAC-SHA1 credential for authenticated camera/controller clients. The shared secret is never delivered to the clients.
- When TURN is not configured, media is attempted directly using STUN. A direct ICE path cannot be guaranteed across every NAT/firewall.
- Ably remains signalling only. It does not relay media.
- One independent PeerConnection is created per browser viewer, up to three viewers.
- Video/audio are never written to Google Sheets or uploaded to GAS.
- DataChannel controls are used after connection; Ably is not used for high-frequency control traffic.

## Polling and traffic

While at least one DataChannel is open, Android sends telemetry over DataChannel and does not poll GAS. New browser offers still arrive through Ably. GAS polling resumes when no control DataChannel is open, allowing queued metadata/commands to be checked during reconnect or idle periods. Location updates remain opt-in and use the configured location interval.
