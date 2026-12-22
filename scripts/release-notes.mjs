// node scripts/release-notes.mjs 1.2.0   prints that version's part of CHANGELOG.md; the app shows it under "What's new".
import { readFileSync } from "node:fs";
import path from "node:path";

const version = process.argv[2];
const text = readFileSync(path.join(import.meta.dirname, "..", "CHANGELOG.md"), "utf8").replace(/\r/g, "");
const part = text.split(/^## /m).find((p) => p.split("\n")[0].trim().split(/\s/)[0] === version);
if (!part) {
  console.error(`CHANGELOG.md has no part that starts with "## ${version}". Add one first.`);
  process.exit(1);
}
console.log(part.slice(part.indexOf("\n") + 1).trim());
