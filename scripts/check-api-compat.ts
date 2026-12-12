import { readFile } from "node:fs/promises";

const module = await import("../src/index.ts");
const exported = Object.keys(module).sort();
const baseline = JSON.parse(
  await readFile(
    new URL("../test/api-baseline.json", import.meta.url),
    "utf8",
  ),
) as { exports: string[] };

const removed = baseline.exports.filter((name) => !exported.includes(name));
const added = exported.filter((name) => !baseline.exports.includes(name));

if (removed.length > 0) {
  console.error(`Removed public exports: ${removed.join(", ")}`);
  process.exitCode = 1;
}
if (added.length > 0) {
  console.log(`New public exports: ${added.join(", ")}`);
}
