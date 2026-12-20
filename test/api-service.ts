import { describe, it, beforeEach } from "node:test";
import * as assert from "node:assert";

import { HTTPError, isPairRequestError } from "../src/http-error.js";
import {
  CircuitBreaker,
  createContextualError,
  ERROR_MESSAGES,
  toError,
} from "../src/api-service-utils.js";

await describe("CircuitBreaker", async () => {
  let breaker: CircuitBreaker;

  beforeEach(() => {
    breaker = new CircuitBreaker();
  });

  await it("starts in CLOSED state", () => {
    assert.strictEqual(breaker.getState(), "CLOSED");
    assert.strictEqual(breaker.isOpen(), false);
  });

  await it("opens after 5 failures", () => {
    for (let i = 0; i < 4; i += 1) {
      breaker.recordFailure();
      assert.strictEqual(breaker.isOpen(), false, `Should not be open after ${i + 1} failures`);
    }

    breaker.recordFailure();
    assert.strictEqual(breaker.getState(), "OPEN");
    assert.strictEqual(breaker.isOpen(), true);
  });

  await it("resets failure count on success", () => {
    breaker.recordFailure();
    breaker.recordFailure();

    // Since getFailureCount is not exposed, we'll verify behavior through state
    breaker.recordSuccess();
    assert.strictEqual(breaker.getState(), "CLOSED");
    assert.strictEqual(breaker.isOpen(), false);
  });

  await it("returns to CLOSED when success recorded after failures", () => {
    for (let i = 0; i < 5; i += 1) {
      breaker.recordFailure();
    }
    assert.strictEqual(breaker.isOpen(), true);

    breaker.recordSuccess();
    assert.strictEqual(breaker.getState(), "CLOSED");
    assert.strictEqual(breaker.isOpen(), false);
  });

  await it("prevents requests when open", () => {
    for (let i = 0; i < 5; i += 1) {
      breaker.recordFailure();
    }

    assert.strictEqual(breaker.isOpen(), true);
    breaker.recordFailure();
    assert.strictEqual(breaker.isOpen(), true);
  });
});

await describe("GError normalization", async () => {
  await it("handles numeric domains and throwing diagnostic getters", () => {
    const converted = toError({ code: 19, domain: 42, message: "Host unreachable" });
    assert.match(converted.message, /domain 42/u);
    assert.match(converted.message, /code 19/u);
    const hostile = new Proxy(
      {},
      {
        get: () => {
          throw new Error("unavailable");
        },
      },
    );
    assert.equal(toError(hostile).message, "Unknown error");
  });
});

await describe("Error Context Wrapping", async () => {
  await it("retains bounded Gio style error details", () => {
    const converted = toError({
      code: 19,
      domain: "g-io-error-quark",
      message: "Host unreachable",
    });
    assert.match(converted.message, /Host unreachable/u);
    assert.match(converted.message, /g-io-error-quark/u);
    assert.match(converted.message, /code 19/u);
  });

  await it("wraps network errors", () => {
    const originalError = new Error("fetch failed");
    const wrapped = createContextualError(originalError, {});

    assert.strictEqual(wrapped.message, ERROR_MESSAGES.NETWORK_ERROR);
    assert.strictEqual(wrapped.category, "NETWORK_ERROR");
    assert.strictEqual(wrapped.originalError, originalError);
  });

  await it("wraps rate limit errors", () => {
    const originalError = new HTTPError("Too many requests", 429);
    const wrapped = createContextualError(originalError, {});

    assert.strictEqual(wrapped.message, ERROR_MESSAGES.RATE_LIMITED);
    assert.strictEqual(wrapped.category, "RATE_LIMITED");
  });

  await it("wraps JSON parse errors", () => {
    const originalError = new Error("JSON parse error");
    const wrapped = createContextualError(originalError, {});

    assert.strictEqual(wrapped.message, ERROR_MESSAGES.INVALID_RESPONSE);
    assert.strictEqual(wrapped.category, "INVALID_RESPONSE");
  });

  await it("wraps unknown errors", () => {
    const originalError = new Error("something unexpected");
    const wrapped = createContextualError(originalError, {});

    assert.strictEqual(wrapped.message, ERROR_MESSAGES.UNKNOWN_ERROR);
    assert.strictEqual(wrapped.category, "UNKNOWN_ERROR");
    assert.strictEqual(wrapped.diagnostic, "something unexpected");
    const longError = new Error("x".repeat(300));
    const bounded = createContextualError(longError);
    assert.strictEqual(bounded.diagnostic?.length, 200);
  });
});

await describe("context information", async () => {
  await it("adds provider context", () => {
    const originalError = new HTTPError("Too many requests", 429);
    const provider = { apiName: "Binance" };
    const wrapped = createContextualError(originalError, { provider });

    assert.ok(wrapped.message.includes("Provider: Binance"));
  });

  await it("adds ticker context", () => {
    const originalError = new HTTPError("Too many requests", 429);
    const ticker = { base: "BTC", quote: "USD" };
    const wrapped = createContextualError(originalError, { ticker });

    assert.ok(wrapped.message.includes("Pair: BTC/USD"));
  });

  await it("adds URL context", () => {
    const originalError = new HTTPError("Too many requests", 429);
    const url = "https://api.example.com/price";
    const wrapped = createContextualError(originalError, { url });

    assert.ok(wrapped.message.includes(`URL: ${url}`));
  });

  await it("combines multiple context pieces", () => {
    const originalError = new HTTPError("Too many requests", 429);
    const context = {
      provider: { apiName: "Kraken" },
      ticker: { base: "ETH", quote: "EUR" },
      url: "https://api.kraken.com/data",
    };
    const wrapped = createContextualError(originalError, context);

    assert.ok(wrapped.message.includes("Provider: Kraken"));
    assert.ok(wrapped.message.includes("Pair: ETH/EUR"));
    assert.ok(wrapped.message.includes("URL: https://api.kraken.com/data"));
  });

  await it("preserves original error for debugging", () => {
    const originalError = new Error("original error message");
    const wrapped = createContextualError(originalError, {});

    assert.strictEqual(wrapped.originalError, originalError);
    assert.strictEqual(wrapped.originalError.message, "original error message");
  });
});

await describe("transport failure policy", async () => {
  await it("distinguishes pair errors from provider outages", () => {
    for (const status of [400, 404, 410, 422]) {
      assert.equal(isPairRequestError(new HTTPError("Invalid market", status)), true);
    }
    for (const status of [401, 403, 429, 451, 500, 503]) {
      assert.equal(isPairRequestError(new HTTPError("Unavailable", status)), false);
    }
    assert.equal(isPairRequestError(new Error("HTTP 404")), false);
  });

  await it("preserves actual HTTP status in contextual diagnostics", () => {
    const wrapped = createContextualError(new HTTPError("Unavailable", 451));
    assert.match(wrapped.message, /HTTP 451/u);
  });

  await it("does not classify arbitrary error text as rate limiting", () => {
    const wrapped = createContextualError(new Error("Invalid symbol 429"));
    assert.ok(!wrapped.message.includes(ERROR_MESSAGES.RATE_LIMITED));
  });

  await it("recovers using an injected monotonic clock", () => {
    let now = 100;
    const breaker = new CircuitBreaker(() => now);
    for (let i = 0; i < 5; i += 1) {
      breaker.recordFailure();
    }
    now += 59_999;
    assert.equal(breaker.isOpen(), true);
    now += 1;
    assert.equal(breaker.isOpen(), false);
    assert.equal(breaker.getState(), "HALF_OPEN");
    breaker.recordFailure();
    assert.equal(breaker.isOpen(), true);
    now += 60_000;
    assert.equal(breaker.isOpen(), false);
    breaker.recordSuccess();
    assert.equal(breaker.getState(), "CLOSED");
  });
});
