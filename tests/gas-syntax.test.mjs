import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../gas/Code.gs", import.meta.url), "utf8");

test("Apps Script source parses as JavaScript", () => {
  assert.doesNotThrow(() => new vm.Script(source, { filename: "gas/Code.gs" }));
});

test("GAS bridge reaches an embedded GitHub Pages ancestor without messaging the host site", () => {
  const start = source.indexOf("function bridge_(id, result) {");
  const end = source.indexOf("\nfunction dispatch_", start);
  assert.ok(start >= 0 && end > start, "bridge_ function should exist");
  const bridgeSource = source.slice(start, end);
  const context = {
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
      createHtmlOutput(html) {
        return { html, setXFrameOptionsMode() { return this; } };
      }
    }
  };
  vm.runInNewContext(bridgeSource + ";this.__bridge = bridge_;", context);
  const output = context.__bridge("request-123", { ok: true });
  const scriptStart = output.html.indexOf("<script>") + "<script>".length;
  const scriptEnd = output.html.indexOf("</script>", scriptStart);
  assert.ok(scriptStart >= "<script>".length && scriptEnd > scriptStart, "bridge response should contain a relay script");
  const script = output.html.slice(scriptStart, scriptEnd);
  assert.ok(script, "bridge response should contain a relay script");

  const host = {
    origin: "https://example.org",
    parent: null,
    received: [],
    postMessage(data, targetOrigin) {
      if (targetOrigin === "*" || targetOrigin === this.origin) this.received.push(data);
    }
  };
  const app = {
    origin: "https://a09848281-prog.github.io",
    parent: host,
    received: [],
    postMessage: host.postMessage
  };
  const googleWrapper = {
    origin: "https://script.google.com",
    parent: app,
    received: [],
    postMessage: host.postMessage
  };
  const gasFrame = {
    origin: "https://script.googleusercontent.com",
    parent: googleWrapper
  };

  vm.runInNewContext(script, { window: gasFrame });
  assert.equal(app.received.length, 1, "GitHub Pages iframe should receive the GAS response");
  assert.equal(host.received.length, 0, "unrelated embedding site must not receive the GAS response");
  assert.equal(app.received[0].channel, "remote-camera-gas");
  assert.equal(app.received[0].requestId, "request-123");
});

test("Pairing preflights Ably configuration before consuming a code", () => {
  assert.match(source, /function ablyApiKeyParts_\(\)/);
  const codeStart = source.indexOf("function pairClaimCode_(r) {");
  const codeEnd = source.indexOf("\nfunction ablyToken_", codeStart);
  const codeBody = source.slice(codeStart, codeEnd);
  assert.ok(codeBody.indexOf("ablyApiKeyParts_()") < codeBody.indexOf("claimDevice_("));
  assert.match(source, /maxPairedControllers: 0/);
  assert.doesNotMatch(source, /activeControllerCount_\(deviceId\) >= 3/);
});
