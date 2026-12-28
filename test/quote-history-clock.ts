import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeCheckpoint,
  encodeCheckpoint,
  makeClockStamp,
} from "../src/quote-checkpoint-model.js";
import { collectTargets } from "../src/poll-targets.js";
import { getProvider } from "../src/providers/index.js";
import { QuoteHistory } from "../src/quote-history.js";
import type { Subscriber } from "../src/poll-types.js";

await test("same-boot quote receipt keeps monotonic basis through wall jumps and checkpoint round trip", () => {
  const wall = Date.UTC(2026, 11, 27, 12);
  const mono = 80_000;
  const provider = getProvider("coinbase");
  const callbacks: string[] = [];
  const subscriber: Subscriber = {
    onUpdateError: () => {
      callbacks.push("error");
    },
    onUpdatePriceData: () => {
      callbacks.push("price");
    },
    onUpdateStart: () => {
      callbacks.push("start");
    },
    options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "USD" },
  };
  const [target] = collectTargets(provider, [subscriber]);
  assert.ok(target);
  const history = new QuoteHistory();
  const receipt = mono - 5000;
  assert.equal(
    history.receive(
      provider,
      target,
      { data: { currency: "BTC", rates: { USD: "42.5" } } },
      new Date(wall - 5000),
      receipt,
    ),
    true,
  );
  const [stored] = history.export([target], wall, mono);
  assert.ok(stored);
  assert.equal(stored.receivedAt.monotonicMs, receipt);
  assert.equal(history.elapsed(target, mono + 10_000, wall - 500_000), 15_000);
  const encoded = encodeCheckpoint({
    bootId: "boot-a",
    entries: [
      {
        attempted: makeClockStamp(wall - 4000, mono - 4000),
        completed: makeClockStamp(wall - 5000, mono - 5000),
        cooldownUntil: null,
        key: target.key,
        provider: provider.apiName,
        quotes: [stored],
        rateLimitUntil: null,
        serverCooldownUntil: null,
        url: target.url,
      },
    ],
    version: 1,
  });
  assert.ok(encoded);
  const [restoredEntry] = decodeCheckpoint(encoded)?.entries ?? [];
  const [restoredQuote] = restoredEntry?.quotes ?? [];
  assert.ok(restoredQuote);
  const restored = new QuoteHistory();
  assert.equal(
    restored.restore(target, restoredQuote, wall + 86_400_000, mono + 10_000, "boot-a", "boot-a"),
    true,
  );
  const [exported] = restored.export([target], wall - 86_400_000, mono + 10_000);
  assert.ok(exported);
  assert.equal(exported.receivedAt.monotonicMs, receipt);
  assert.deepEqual(
    exported.prices.map((item) => item.value),
    [42.5],
  );
});
