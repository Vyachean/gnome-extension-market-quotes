import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatTemplate } from "../src/format/template.js";
import { toSegmentStr } from "../src/format/moscow-time.js";
import { format } from "../src/format/format.js";

await describe("indicator templates", async () => {
  const fields = { b: "BTC", moscow: "10:00", q: "USD", raw: 10, v: "10.00" };
  await it("retains named, escaped and indexed placeholders", () => {
    assert.equal(
      formatTemplate("{{{b}}} {0.q} {v} {raw} {missing}", fields, toSegmentStr),
      "{BTC} USD 10.00 10 ",
    );
  });
  await it("retains the segment transformer", () => {
    assert.equal(formatTemplate("{moscow!segment}", fields, toSegmentStr), toSegmentStr("10:00"));
  });
  await it("does not expose object prototype methods", () => {
    assert.equal(formatTemplate("{constructor} {toString}", fields, toSegmentStr), " ");
  });
  await it("supports the documented quote currency field", () => {
    assert.equal(format(10, { base: "BTC", format: "{b}/{q}", quote: "USD" }), "BTC/USD");
  });
});
