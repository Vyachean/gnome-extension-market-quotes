import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getProvider } from "../src/providers/index.js";
import {
  collectTargets,
  effectiveCadence,
  nextUrl,
  quoteAgeDeadlines,
  sameTargets,
} from "../src/poll-targets.js";
import { QuoteHistory } from "../src/quote-history.js";
import { RefreshQueue } from "../src/refresh-queue.js";
import { REQUEST_TIME_BUDGET_MS } from "../src/poll-budget.js";
import type { PriceData, Subscriber } from "../src/poll-types.js";

function subscriber(quote: string, values: number[], errors: Error[], base = "BTC"): Subscriber {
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
    options: { api: "coinbase", attribute: "last", base, format: "{v}", quote },
  };
}

function assertFairRotation(): void {
  const provider = getProvider("coinbase");
  const targets = collectTargets(provider, [
    subscriber("USD", [], [], "BTC"),
    subscriber("GEL", [], [], "ETH"),
    subscriber("EUR", [], [], "USD"),
  ]);
  const attempts = new Map<string, number>();
  const duplicateTargets = collectTargets(provider, [
    subscriber("USD", [], [], "BTC"),
    subscriber("USD", [], [], "BTC"),
    subscriber("GEL", [], [], "ETH"),
    subscriber("EUR", [], [], "USD"),
  ]);
  assert.equal(new Set(duplicateTargets.map((target) => target.url)).size, 3);
  const first = nextUrl(duplicateTargets, attempts);
  assert.equal(first, targets[0]?.url);
  assert.ok(first !== undefined);
  attempts.set(first, 0);
  const second = nextUrl(duplicateTargets, attempts);
  assert.equal(second, targets[1]?.url);
  assert.ok(second !== undefined);
  attempts.set(second, 60_000);
  const third = nextUrl(duplicateTargets, attempts);
  assert.equal(third, targets[2]?.url);
  assert.ok(third !== undefined);
  attempts.set(third, 120_000);

  // Removing and reordering targets preserves their deadlines and advances the
  // Oldest remaining URL, without creating a second request for a duplicate.
  const changedTargets = collectTargets(provider, [
    subscriber("EUR", [], [], "USD"),
    subscriber("USD", [], [], "BTC"),
    subscriber("USD", [], [], "BTC"),
  ]);
  assert.equal(new Set(changedTargets.map((target) => target.url)).size, 2);
  assert.equal(nextUrl(changedTargets, attempts), targets[0]?.url);
}

await describe("shared URL cadence", async () => {
  await it("keeps ticker identity while applying the fastest cadence per shared URL", () => {
    const provider = getProvider("coinbase");
    const fast = Object.assign(subscriber("USD", [], []), {
      options: {
        api: "coinbase",
        attribute: "last",
        base: "BTC",
        format: "{v}",
        quote: "USD",
        update_interval: 60,
      },
    }) as Subscriber;
    const slow = Object.assign(subscriber("EUR", [], []), {
      options: {
        api: "coinbase",
        attribute: "last",
        base: "BTC",
        format: "{v}",
        quote: "EUR",
        update_interval: 600,
      },
    }) as Subscriber;
    const targets = collectTargets(provider, [slow, fast]);
    assert.equal(targets.length, 2);
    assert.equal(targets[0]?.url, targets[1]?.url);
    assert.equal(effectiveCadence(targets).get(targets[0]?.url ?? ""), 60_000);
    assert.deepEqual(
      targets.map((target) => target.interval),
      [600_000, 60_000],
    );
    assert.equal(
      targets[0]?.interval,
      600_000,
      "The slow row keeps its own requested interval for row-level guidance",
    );
    const sharedUrl = targets[0].url;
    assert.equal(
      effectiveCadence(targets).get(sharedUrl),
      60_000,
      "The shared URL is served at the faster subscriber cadence",
    );
  });
});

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

  await it("selects one unique URL per request slot fairly across target changes", () => {
    assertFairRotation();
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

await describe("per-indicator polling cadence", async () => {
  await it("uses the fastest interval for subscribers sharing a URL", () => {
    const provider = getProvider("coinbase");
    const fast = subscriber("USD", [], []);
    fast.options.update_interval = 30;
    const slow = subscriber("USD", [], []);
    slow.options.update_interval = 600;
    const shared = collectTargets(provider, [slow, fast]);
    assert.equal(shared.length, 1);
    assert.equal(shared[0]?.interval, 60_000);
    const slowOnly = subscriber("USD", [], []);
    slowOnly.options.update_interval = 300;
    const slower = collectTargets(provider, [slowOnly]);
    assert.equal(slower[0]?.interval, 300_000);
  });

  await it("bounds quote age by effective cadence and unique URL contention", () => {
    const provider = getProvider("coinbase");
    const oneAuto = collectTargets(provider, [subscriber("USD", [], [])]);
    const threeAuto = collectTargets(provider, [
      subscriber("USD", [], []),
      subscriber("GEL", [], [], "ETH"),
      subscriber("EUR", [], [], "USD"),
    ]);
    const fast = subscriber("USD", [], []);
    fast.options.update_interval = 5;
    const daily = subscriber("EUR", [], [], "ETH");
    daily.options.update_interval = 86_400;
    const mixed = collectTargets(provider, [fast, daily]);
    const minimum = provider.interval * 1000;
    assert.equal(
      quoteAgeDeadlines(oneAuto, minimum).get(oneAuto[0]?.url ?? ""),
      minimum + minimum + REQUEST_TIME_BUDGET_MS,
    );
    assert.equal(
      quoteAgeDeadlines(threeAuto, minimum).get(threeAuto[0]?.url ?? ""),
      minimum + 3 * (minimum + REQUEST_TIME_BUDGET_MS),
    );
    assert.equal(
      quoteAgeDeadlines(mixed, minimum).get(mixed[0]?.url ?? ""),
      minimum + 2 * (minimum + REQUEST_TIME_BUDGET_MS),
    );
    assert.equal(
      quoteAgeDeadlines(mixed, minimum).get(mixed[1]?.url ?? ""),
      86_400_000 + 2 * (minimum + REQUEST_TIME_BUDGET_MS),
    );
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
