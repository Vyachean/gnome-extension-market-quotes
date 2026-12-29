import { it } from "node:test";
import * as assert from "node:assert";
import { quoteStatus } from "../src/indicator-display.js";

const status = (
  refresh: Parameters<typeof quoteStatus>[0]["refresh"],
  gettext: (text: string) => string = (text) => text,
): string => quoteStatus({ hasError: false, hasRate: false, refresh, stale: false }, gettext);

await it("keeps every no-rate refresh action visible without inventing a time", () => {
  assert.equal(status("idle"), "Waiting for first quote");
  assert.equal(status("offline"), "Offline · resumes when connected");
  assert.equal(status("loading"), "Refreshing first quote");
  assert.equal(status("queued"), "First quote queued");
  assert.equal(status("waiting"), "Waiting for first quote");
  assert.equal(status("cooldown"), "Waiting for provider cooldown");
  assert.equal(
    status("cooldown", (value) =>
      value === "Waiting for provider cooldown" ? "Ожидание паузы провайдера" : value,
    ),
    "Ожидание паузы провайдера",
  );
});

await it("keeps the unavailable status for an actual first-quote failure", () => {
  assert.equal(
    quoteStatus({ hasError: true, hasRate: false, refresh: "idle", stale: false }, (text) => text),
    "No valid rate; conversion unavailable",
  );
});
