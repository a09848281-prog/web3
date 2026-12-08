import test from "node:test";
import assert from "node:assert/strict";

const isValidEnvelope = (message, now = Date.now()) => Boolean(
  message && message.protocolVersion === 3 &&
  typeof message.messageId === "string" && message.messageId.length > 0 &&
  typeof message.deviceId === "string" && message.deviceId.length > 0 &&
  typeof message.sessionId === "string" &&
  Number.isFinite(message.timestamp) && Number.isFinite(message.expiresAt) &&
  message.expiresAt > now && message.expiresAt - message.timestamp <= 30_000 &&
  typeof message.messageType === "string" && message.payload && typeof message.payload === "object"
);

test("accepts an unexpired v3 envelope", () => {
  const now = 1_000_000;
  assert.equal(isValidEnvelope({protocolVersion:3,messageId:"m1",deviceId:"d1",sessionId:"s1",timestamp:now,expiresAt:now+1000,messageType:"offer",payload:{}}, now), true);
});
test("rejects expired envelope", () => {
  assert.equal(isValidEnvelope({protocolVersion:3,messageId:"m1",deviceId:"d1",sessionId:"s1",timestamp:1,expiresAt:2,messageType:"offer",payload:{}}, 3), false);
});
test("rejects wrong protocol and oversized expiry", () => {
  const base={protocolVersion:3,messageId:"m1",deviceId:"d1",sessionId:"s1",timestamp:1000,expiresAt:2000,messageType:"ice",payload:{}};
  assert.equal(isValidEnvelope({...base,protocolVersion:2}, 1000), false);
  assert.equal(isValidEnvelope({...base,expiresAt:1000+30001}, 1000), false);
});
test("rejects incomplete and replay-prone identifiers", () => {
  const base={protocolVersion:3,messageId:"m1",deviceId:"d1",sessionId:"s1",timestamp:1000,expiresAt:2000,messageType:"offer",payload:{}};
  assert.equal(isValidEnvelope({...base,messageId:""}, 1000), false);
  assert.equal(isValidEnvelope({...base,deviceId:""}, 1000), false);
});
