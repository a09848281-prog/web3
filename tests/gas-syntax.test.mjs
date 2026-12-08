import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../gas/Code.gs", import.meta.url), "utf8");

test("Apps Script source parses as JavaScript", () => {
  assert.doesNotThrow(() => new vm.Script(source, { filename: "gas/Code.gs" }));
});
