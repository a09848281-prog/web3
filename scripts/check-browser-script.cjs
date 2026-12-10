"use strict";

const fs = require("node:fs");
const vm = require("node:vm");

for (const filename of ["app.js", "history-buffer.js"]) {
  try {
    // Both files are classic browser scripts loaded by normal script tags.
    const source = fs.readFileSync(filename, "utf8");
    new vm.Script(source, { filename });
    process.stdout.write(filename + " syntax: OK\\n");
  } catch (error) {
    process.stderr.write(String(error && error.stack ? error.stack : error) + "\\n");
    process.exitCode = 1;
  }
}
