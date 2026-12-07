import { describe, it, beforeEach } from "node:test";
import * as assert from "node:assert";

import { CircuitBreaker, createContextualError, ERROR_MESSAGES } from "../src/api-service-utils.js";

void describe("CircuitBreaker", () => {
  let breaker: CircuitBreaker;

  beforeEach(() => {
    breaker = new CircuitBreaker();
  });

  void it("starts in CLOSED state", () => {
    assert.strictEqual(breaker.getState(), "CLOSED");
    assert.strictEqual(breaker.isOpen(), false);
  });

  void it("opens after 5 failures", () => {
    for (let i = 0; i < 4; i++) {
      breaker.recordFailure();
      assert.strictEqual(breaker.isOpen(), false, `Should not be open after ${i + 1} failures`);
    }

    breaker.recordFailure(); // 5th failure
    assert.strictEqual(breaker.getState(), "OPEN");
    assert.strictEqual(breaker.isOpen(), true);
  });

  void it("resets failure count on success", () => {
    breaker.recordFailure();
    breaker.recordFailure();

    // Since getFailureCount is not exposed, we'll verify behavior through state
    breaker.recordSuccess();
    assert.strictEqual(breaker.getState(), "CLOSED");
    assert.strictEqual(breaker.isOpen(), false);
  });

  void it("returns to CLOSED when success recorded after failures", () => {
    for (let i = 0; i < 5; i++) {
      breaker.recordFailure();
    }
    assert.strictEqual(breaker.isOpen(), true);

    breaker.recordSuccess();
    assert.strictEqual(breaker.getState(), "CLOSED");
    assert.strictEqual(breaker.isOpen(), false);
  });

  void it("prevents requests when open", () => {
    for (let i = 0; i < 5; i++) {
      breaker.recordFailure();
    }

    assert.strictEqual(breaker.isOpen(), true);
    breaker.recordFailure(); // Try another failure while open
    assert.strictEqual(breaker.isOpen(), true); // Should still be open
  });
});

void describe("Error Context Wrapping", () => {
  void it("wraps network errors", () => {
    const originalError = new Error("fetch failed");
    const wrapped = createContextualError(originalError, {});

    assert.ok(wrapped.message.includes(ERROR_MESSAGES.NETWORK_ERROR));
    assert.strictEqual(wrapped.originalError, originalError);
  });

  void it("wraps rate limit errors", () => {
    const originalError = new Error("HTTP 429");
    const wrapped = createContextualError(originalError, {});

    assert.ok(wrapped.message.includes(ERROR_MESSAGES.RATE_LIMITED));
  });

  void it("wraps JSON parse errors", () => {
    const originalError = new Error("JSON parse error");
    const wrapped = createContextualError(originalError, {});

    assert.ok(wrapped.message.includes(ERROR_MESSAGES.INVALID_RESPONSE));
  });

  void it("wraps unknown errors", () => {
    const originalError = new Error("something unexpected");
    const wrapped = createContextualError(originalError, {});

    assert.ok(wrapped.message.includes(ERROR_MESSAGES.UNKNOWN_ERROR));
  });

  void it("adds provider context", () => {
    const originalError = new Error("HTTP 429");
    const provider = { apiName: "Binance" };
    const wrapped = createContextualError(originalError, { provider });

    assert.ok(wrapped.message.includes("Provider: Binance"));
  });

  void it("adds ticker context", () => {
    const originalError = new Error("HTTP 429");
    const ticker = { base: "BTC", quote: "USD" };
    const wrapped = createContextualError(originalError, { ticker });

    assert.ok(wrapped.message.includes("Pair: BTC/USD"));
  });

  void it("adds URL context", () => {
    const originalError = new Error("HTTP 429");
    const url = "https://api.example.com/price";
    const wrapped = createContextualError(originalError, { url });

    assert.ok(wrapped.message.includes(`URL: ${url}`));
  });

  void it("combines multiple context pieces", () => {
    const originalError = new Error("HTTP 429");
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

  void it("preserves original error for debugging", () => {
    const originalError = new Error("original error message");
    const wrapped = createContextualError(originalError, {});

    assert.strictEqual(wrapped.originalError, originalError);
    assert.strictEqual(wrapped.originalError.message, "original error message");
  });
});
