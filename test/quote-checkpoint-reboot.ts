import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeCheckpoint,
  encodeCheckpoint,
  makeClockStamp,
  restoreClockStamp,
  type Checkpoint,
} from "../src/quote-checkpoint-model.js";
import { collectTargets } from "../src/poll-targets.js";
import { getProvider } from "../src/providers/index.js";
import { QuoteHistory } from "../src/quote-history.js";
import type { Subscriber } from "../src/poll-types.js";

function checkNegativeRebootBasis(
  target: NonNullable<ReturnType<typeof collectTargets>[number]>,
  stored: NonNullable<ReturnType<QuoteHistory["export"]>[number]>,
  prices: readonly { readonly date: number; readonly value: number }[],
  wall: number,
): void {
  const history = new QuoteHistory();
  const rebootWall = wall + 3 * 86_400_000;
  assert.equal(history.restore(target, stored, rebootWall, 1000, "boot-a", "boot-b"), true);
  const [exported] = history.export([target], rebootWall, 1000);
  assert.ok(exported);
  assert.equal(exported.receivedAt.monotonicMs, null);
  assert.deepEqual(exported.prices, prices);
}

await test("quote and event receipts round trip with wall fallback across reboot", () => {
  const wall = Date.UTC(2026, 11, 27, 12);
  const monotonic = 80_000;
  const provider = getProvider("coinbase");
  const callbacks: unknown[] = [];
  const subscriber: Subscriber = {
    onUpdateError: (error) => {
      callbacks.push(error);
    },
    onUpdatePriceData: (items) => {
      callbacks.push(items.length);
    },
    onUpdateStart: () => {
      callbacks.push("start");
    },
    options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "USD" },
  };
  const [target] = collectTargets(provider, [subscriber]);
  assert.ok(target);
  const prices = [{ date: wall - 10_000, value: 42.5 }];
  const checkpoint: Checkpoint = {
    bootId: "boot-a",
    entries: [
      {
        attempted: makeClockStamp(wall - 12_000, monotonic - 12_000),
        completed: makeClockStamp(wall - 10_000, monotonic - 10_000),
        cooldownUntil: null,
        key: target.key,
        provider: provider.apiName,
        quotes: [
          {
            key: target.key,
            prices,
            receivedAt: makeClockStamp(wall - 10_000, null),
            stale: false,
            url: target.url,
          },
        ],
        rateLimitUntil: null,
        serverCooldownUntil: null,
        url: target.url,
      },
    ],
    version: 1,
  };
  const encoded = encodeCheckpoint(checkpoint);
  assert.ok(encoded);
  const decoded = decodeCheckpoint(encoded);
  assert.ok(decoded);
  const [saved] = decoded.entries;
  assert.ok(saved);
  assert.equal(
    restoreClockStamp(saved.completed, "boot-a", "boot-b", wall, monotonic),
    monotonic - 10_000,
  );
  const history = new QuoteHistory();
  const [storedQuote] = saved.quotes;
  assert.ok(storedQuote);
  assert.equal(history.restore(target, storedQuote, wall, monotonic, "boot-a", "boot-b"), true);
  const receipt = history.export([target], wall, monotonic)[0]?.receivedAt;
  assert.ok(receipt);
  assert.equal(receipt.monotonicMs, monotonic - 10_000);
  assert.deepEqual(history.export([target], wall, monotonic)[0]?.prices, prices);
  checkNegativeRebootBasis(target, storedQuote, prices, wall);
});
