import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRetryAfter, retryDelay } from "../src/retry-policy.js";

await describe("retry policy", async () => {
  await it("parses delay seconds and HTTP dates", () => {
    assert.equal(parseRetryAfter("120", 0), 120_000);
    assert.equal(parseRetryAfter("Thu, 01 Jan 1970 00:01:00 GMT", 10_000), 50_000);
    assert.equal(parseRetryAfter("Thu, 01 Jan 1970 00:01:00 GMT", 70_000), 0);
    assert.equal(parseRetryAfter("0", 0), 0);
  });

  await it("rejects malformed guidance", () => {
    for (const value of [null, "", "-1", "1.5", "tomorrow", "1e3"]) {
      assert.equal(parseRetryAfter(value, 0), undefined);
    }
    const excessive = "9".repeat(400);
    assert.ok(Number.isFinite(parseRetryAfter(excessive, 0)));
  });

  await it("respects explicit delays and caps exponential fallback", () => {
    assert.equal(retryDelay(1, 3_600_000, 0), 3_600_000);
    assert.equal(retryDelay(1, undefined, 0), 15_000);
    assert.equal(retryDelay(2, undefined, 0), 30_000);
    assert.equal(retryDelay(100, undefined, 1), 300_000);
  });
});
