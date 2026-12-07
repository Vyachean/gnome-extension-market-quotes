import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RateLimiter } from "../src/rate-limiter.js";

await describe("rolling HTTP rate limit", async () => {
  await it("isolates hosts and rejects excess requests", () => {
    const limiter = new RateLimiter(1000, 2);
    assert.equal(limiter.rateLimit("a.example", 0), false);
    assert.equal(limiter.rateLimit("a.example", 100), false);
    assert.equal(limiter.rateLimit("a.example", 200), true);
    assert.equal(limiter.rateLimit("b.example", 200), false);
    assert.equal(limiter.rateLimit("a.example", 1000), false);
  });

  await it("clears the budget when the service is destroyed", () => {
    const limiter = new RateLimiter(1000, 1);
    assert.equal(limiter.rateLimit("a.example", 0), false);
    assert.equal(limiter.rateLimit("a.example", 1), true);
    limiter.clear();
    assert.equal(limiter.rateLimit("a.example", 1), false);
  });
});
