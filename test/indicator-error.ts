import { it } from "node:test";
import * as assert from "node:assert";
import { createContextualError, ERROR_MESSAGES } from "../src/api-service-utils.js";
import { formatStatusError, MAX_ERROR_LENGTH, quoteStatus } from "../src/indicator-display.js";
import { HTTPError } from "../src/http-error.js";

const gettext = (text: string): string =>
  text === ERROR_MESSAGES.UNKNOWN_ERROR ? "Translated category" : `Translated ${text}`;
const status = (
  hasError: boolean,
  stale: boolean,
  refresh: Parameters<typeof quoteStatus>[0]["refresh"],
): string => quoteStatus({ hasError, hasRate: true, refresh, stale }, (value) => value);

await it("translates categories and labels bounded diagnostics separately", () => {
  const error = createContextualError(new Error("x".repeat(300)));
  const message = formatStatusError(error, gettext);
  assert.strictEqual(message, `Translated category\nTranslated Details: ${"x".repeat(200)}`);
  assert.ok(message.length < MAX_ERROR_LENGTH);
  const http = new HTTPError("Unavailable", 451);
  assert.strictEqual(formatStatusError(http, gettext), http.format("\n\n"));
});

await it("distinguishes current, delayed, retrying, queued, offline and unavailable quotes", () => {
  assert.strictEqual(status(false, false, "idle"), "Rate is current");
  assert.strictEqual(status(false, true, "idle"), "Last known rate · update delayed");
  assert.strictEqual(
    status(true, false, "idle"),
    "Last known rate · couldn't update; will retry automatically",
  );
  assert.strictEqual(
    status(false, false, "cooldown"),
    "Last known rate · waiting for provider cooldown",
  );
  assert.strictEqual(status(false, false, "queued"), "Last known rate · refresh queued");
  assert.strictEqual(status(false, false, "loading"), "Last known rate · refreshing");
  assert.strictEqual(
    status(false, false, "offline"),
    "Last known rate · updates resume when connected",
  );
  assert.strictEqual(
    quoteStatus(
      { hasError: true, hasRate: false, refresh: "idle", stale: false },
      (value) => value,
    ),
    "No valid rate; conversion unavailable",
  );
});
