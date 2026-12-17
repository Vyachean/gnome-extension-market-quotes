import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getProvider } from "../src/providers/index.js";
import { collectTargets, nextUrl, sameTargets } from "../src/poll-targets.js";
import { QuoteHistory } from "../src/quote-history.js";
import { RefreshQueue } from "../src/refresh-queue.js";
import type { PriceData, Subscriber } from "../src/poll-types.js";

function subscriber(quote: string, values: number[], errors: Error[]): Subscriber {
  return {
    onUpdateError: (error) => {
      errors.push(error);
    },
    onUpdatePriceData: (prices: PriceData[]) => {
      const [price] = prices;
      if (price !== undefined) {
        values.push(price.value);
      }
    },
    onUpdateStart: () => {
      // No UI in this fixture.
    },
    options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote },
  };
}

await describe("poll targets", async () => {
  await it("removes a manually queued URL when an ordinary poll takes it", () => {
    const queue = new RefreshQueue();
    queue.enqueue("manual");
    queue.enqueue("ordinary");
    assert.equal(queue.take("ordinary"), "ordinary");
    assert.equal(queue.take(), "manual");
    assert.equal(queue.take(), undefined);
  });
  await it("groups duplicate pairs and chooses unrequested URLs first", () => {
    const provider = getProvider("coinbase");
    const one = subscriber("USD", [], []);
    const two = subscriber("USD", [], []);
    const three = subscriber("GEL", [], []);
    const targets = collectTargets(provider, [one, two, three]);
    assert.equal(targets.length, 2);
    const [usd, gel] = targets;
    assert.ok(usd);
    assert.ok(gel);
    assert.equal(usd.subscribers.length, 2);
    assert.equal(usd.url, gel.url);
    assert.ok(sameTargets(targets, [gel, usd]));
    assert.equal(nextUrl(targets, new Map()), usd.url);
  });

  await it("isolates malformed pairs and retains the last valid quote", () => {
    const provider = getProvider("coinbase");
    const values: number[] = [];
    const errors: Error[] = [];
    const [target] = collectTargets(provider, [subscriber("GEL", values, errors)]);
    assert.ok(target);
    const history = new QuoteHistory();
    assert.equal(
      history.receive(
        provider,
        target,
        { data: { currency: "BTC", rates: { GEL: "100" } } },
        new Date(0),
      ),
      true,
    );
    assert.equal(
      history.receive(
        provider,
        target,
        { data: { currency: "BTC", rates: { GEL: "NaN" } } },
        new Date(1),
      ),
      false,
    );
    assert.deepEqual(values, [100]);
    assert.equal(errors.length, 1);
    history.replay(target);
    assert.deepEqual(values, [100, 100]);
    assert.equal(errors.length, 2);
    history.retain([]);
    history.replay(target);
    assert.deepEqual(values, [100, 100]);
  });
});

await describe("refresh queue", async () => {
  await it("coalesces URLs and alternates queued work with ordinary polling", () => {
    const queue = new RefreshQueue();
    queue.enqueue("a");
    queue.enqueue("a");
    queue.enqueue("b");
    assert.equal(queue.take("ordinary"), "ordinary");
    assert.equal(queue.take("ordinary"), "a");
    assert.equal(queue.take("ordinary"), "ordinary");
    assert.equal(queue.take("ordinary"), "b");
  });

  await it("retains only configured URLs and clears on disable", () => {
    const queue = new RefreshQueue();
    queue.enqueue("removed");
    queue.enqueue("kept");
    queue.retain(new Set(["kept"]));
    assert.equal(queue.take(), "kept");
    queue.enqueue("kept");
    queue.clear();
    assert.equal(queue.take(), undefined);
  });
});
