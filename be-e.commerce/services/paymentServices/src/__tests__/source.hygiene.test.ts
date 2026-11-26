// A raw NUL byte in a .ts file makes git treat it as binary (no diff, blame or
// text merge) and an editor that strips it silently changes the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
  });

test("no source file contains a raw NUL byte", () => {
  const src = path.join(__dirname, "..");
  const bad = walk(src).filter((f) => fs.readFileSync(f).includes(0));
  assert.deepEqual(bad.map((f) => path.relative(src, f)), []);
});
