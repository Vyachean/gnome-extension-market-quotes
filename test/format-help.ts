import assert from "node:assert/strict";
import test from "node:test";
import { format, formatHelpRows } from "../src/format/format.js";

const identity = (message: string): string => message;

await test("format help documents every placeholder family once", () => {
  const keys = formatHelpRows(identity).map(([key]) => key);
  assert.equal(new Set(keys).size, keys.length);
  for (const expected of [
    "{q}",
    "{qs}",
    "{b}",
    "{bs}",
    "{btc}",
    "{v}",
    "{mv}",
    "{kv}",
    "{satv}",
    "{v0} … {v8}",
    "{mv0} … {mv8}",
    "{kv0} … {kv8}",
    "{satv0} … {satv8}",
    "{moscow}",
    "{moscow!segment}",
    "{raw}",
  ]) {
    assert.ok(keys.includes(expected), `missing ${expected}`);
  }
  assert.ok(formatHelpRows(identity).every(([, description]) => description.trim() !== ""));
});

await test("precision range rows name every supported digit count with a literal example", () => {
  const rows = new Map(formatHelpRows(identity));
  for (const [range, prefix] of [
    ["{v0} … {v8}", "v"],
    ["{mv0} … {mv8}", "mv"],
    ["{kv0} … {kv8}", "kv"],
    ["{satv0} … {satv8}", "satv"],
  ] as const) {
    const description = rows.get(range) ?? "";
    assert.ok(description.includes(`{${prefix}3}`), `${range} lacks a literal example`);
    assert.ok(description.includes("0 to 8"), `${range} does not state the full precision range`);
  }
});

await test("every documented precision renders with the real formatter", () => {
  for (const prefix of ["", "m", "k", "sat"]) {
    for (let digits = 0; digits <= 8; digits += 1) {
      const output = format(1234.5, { base: "BTC", format: `{${prefix}v${digits}}`, quote: "USD" });
      assert.notEqual(output, "", `{${prefix}v${digits}} rendered empty`);
    }
  }
});

await test("documented placeholders render with the real formatter", () => {
  const output = format(1234.5, { base: "BTC", format: "{b}/{q} {v0}|{raw}", quote: "USD" });
  // Grouping and decimal separators are locale-dependent; the raw placeholder is not.
  assert.match(output, /^BTC\/USD \S+\|1234\.5$/u);
  assert.equal(format(undefined, { base: "BTC", format: "{raw}", quote: "USD" }), "undefined");
});
