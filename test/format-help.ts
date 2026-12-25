import assert from "node:assert/strict";
import test from "node:test";
import { format, formatHelpRows } from "../src/format/format.js";

const identity = (message: string): string => message;

await test("format help documents every placeholder family once", () => {
  const keys = formatHelpRows(identity).map(([key]) => key);
  assert.equal(new Set(keys).size, keys.length);
  for (const expected of [
    "q",
    "qs",
    "b",
    "bs",
    "btc",
    "v",
    "mv",
    "kv",
    "satv",
    "(m|k|sat)v0",
    "(m|k|sat)v2",
    "(m|k|sat)v8",
    "moscow",
    "moscow!segment",
    "raw",
  ]) {
    assert.ok(keys.includes(expected), `missing ${expected}`);
  }
  assert.ok(formatHelpRows(identity).every(([, description]) => description.trim() !== ""));
});

await test("documented placeholders render with the real formatter", () => {
  const output = format(1234.5, { base: "BTC", format: "{b}/{q} {v0}|{raw}", quote: "USD" });
  // Grouping and decimal separators are locale-dependent; the raw placeholder is not.
  assert.match(output, /^BTC\/USD \S+\|1234\.5$/u);
  assert.equal(format(undefined, { base: "BTC", format: "{raw}", quote: "USD" }), "undefined");
});
