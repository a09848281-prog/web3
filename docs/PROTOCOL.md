# Web3 signalling and media protocol

## Connection roles

- Android APK is the camera peer and owns the foreground capture service.
- Browser/PWA is a controller. Each successful pairing creates one controller ID.
- Ably Pub/Sub carries signalling messages only. Video, microphone audio and still-image previews do not pass through Ably or GAS.
- WebRTC DataChannel `remote-control` carries live controls, acknowledgements and telemetry after the peer connection is established.

## Channel isolation

For device ID `D` and controller ID `C`:

| Channel | Publisher | Subscriber | Use |
|---|---|---|---|
| `camera:D:from-controller` | Paired browser controllers | Android camera | Web offer, ICE, hangup |
| `camera:D:to-controller:C` | Android camera | Only controller C | Answer, ICE, errors |

GAS authenticates each caller and issues a five-minute Ably JWT. Controller JWT capabilities permit publishing to the shared device inbox and subscribing only to that controller's own response channel. The Android JWT can subscribe to the device inbox and publish to the device's controller-response namespace. The raw Ably API key is stored only in Apps Script Script Properties.

The Android peer checks the Ably-authenticated `clientId`, the reply-channel suffix, the device ID, session ID, protocol version, timestamp, expiry and duplicate message ID before accepting a signal. GAS revokes controller records on unpair. Unused controller records are released after 30 minutes without an authenticated activity/token refresh.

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

Messages expire after 30 seconds. QR pairing tokens are one-use and expire after two minutes.

## Message types

- `offer`: `payload.description = { type: "offer", sdp }`
- `answer`: `payload.description = { type: "answer", sdp }`
- `ice`: `payload.candidate` is an RTCIceCandidate JSON object
- `hangup`: closes only the identified viewer session
- `error`: `payload.reason` provides a short diagnostic message

Both peers publish the SDP offer/answer as soon as the local description is installed, then trickle ICE candidates as they are discovered. Either side can receive candidates before or after the remote description is installed; candidates received early are queued until the description is ready. This avoids waiting for full ICE gathering and avoids losing candidates when gathering takes longer than a fixed timeout.

## Media policy

- STUN only; there is no TURN, SFU or media relay in this build.
- If NAT/firewall policy prevents direct ICE connectivity, the call fails visibly; Ably cannot relay the media.
- One independent PeerConnection is created per browser viewer, up to three viewers.
- Video/audio are never written to Google Sheets or uploaded to GAS.
- DataChannel controls are used after connection; Ably is not used for high-frequency control traffic.

## Polling and traffic

While at least one DataChannel is open, Android sends telemetry over DataChannel and does not poll GAS. New browser offers still arrive through Ably. GAS polling resumes when no control DataChannel is open, allowing queued metadata/commands to be checked during reconnect or idle periods. Location updates remain opt-in and use the configured location interval.
