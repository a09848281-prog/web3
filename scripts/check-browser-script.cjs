"use strict";

const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("app.js", "utf8");
try {
  // app.js is a classic browser script loaded by a normal script tag, not an ES module.
  new vm.Script(source, { filename: "app.js" });
  process.stdout.write("Browser script syntax: OK\\n");
} catch (error) {
  process.stderr.write(String(error && error.stack ? error.stack : error) + "\\n");
  process.exitCode = 1;
}
