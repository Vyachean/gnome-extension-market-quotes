import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseIndicator } from "../src/settings.js";
import { positivePrice, validateSymbol } from "../src/validation.js";

describe("external data boundaries", () => {
  it("preserves legacy currency settings", () => {
    const options = parseIndicator(JSON.stringify({api:"coinbase", coin:"BTC", currency:"GEL", show_base_currency:true}));
    assert.equal(options.base, "BTC");
    assert.equal(options.quote, "GEL");
    assert.equal(options.format, "{b}/{q} {v}");
  });
  it("rejects malformed and oversized settings", () => {
    for (const raw of ["null","[]","{", JSON.stringify({api:"constructor"}), JSON.stringify({quote:"USD&foo=x"}), JSON.stringify({base:"../x"}), JSON.stringify({show_change:"false"}), JSON.stringify({format:"x".repeat(9000)})]) {
      assert.throws(() => parseIndicator(raw));
    }
  });
  it("accepts decimal numbers and scientific notation only", () => {
    for (const raw of ["0x10", "0b10", "Infinity", false, [], 0, -1, null]) {
      assert.throws(() => positivePrice(raw), /invalid price/);
    }
    assert.equal(positivePrice("1.25e-4"), 0.000125);
    assert.equal(positivePrice("12.5"), 12.5);
  });
  it("rejects URL path and query delimiters in symbols", () => {
    for (const raw of ["../BTC", "..", "BTC?x=1", "BTC#x", "%2f", "a/b", "x".repeat(65)]) {
      assert.throws(() => validateSymbol(raw));
    }
    assert.equal(validateSymbol("bitcoin-cash"), "bitcoin-cash");
  });
});
