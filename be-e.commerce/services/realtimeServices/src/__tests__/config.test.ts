import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../config";

const capture = (fn: () => void): string[] => {
  const orig = console.warn;
  const lines: string[] = [];
  console.warn = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    fn();
  } finally {
    console.warn = orig;
  }
  return lines;
};

describe("realtime config", () => {
  it("warns when INTERNAL_SECRET is empty", () => {
    const lines = capture(() => loadConfig({ JWT_SECRET: "x" }));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /INTERNAL_SECRET/);
  });

  it("does not warn when INTERNAL_SECRET is set", () => {
    const lines = capture(() => loadConfig({ JWT_SECRET: "x", INTERNAL_SECRET: "s" }));
    assert.deepEqual(lines, []);
  });
});
