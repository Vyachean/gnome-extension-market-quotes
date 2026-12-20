import { it } from "node:test";
import * as assert from "node:assert";
import { createContextualError, ERROR_MESSAGES } from "../src/api-service-utils.js";
import { formatStatusError, MAX_ERROR_LENGTH } from "../src/indicator-display.js";
import { HTTPError } from "../src/http-error.js";

const gettext = (text: string): string =>
  text === ERROR_MESSAGES.UNKNOWN_ERROR ? "Translated category" : `Translated ${text}`;

await it("translates categories and labels bounded diagnostics separately", () => {
  const error = createContextualError(new Error("x".repeat(300)));
  const message = formatStatusError(error, gettext);
  assert.strictEqual(message, `Translated category\nTranslated Details: ${"x".repeat(200)}`);
  assert.ok(message.length < MAX_ERROR_LENGTH);
  const http = new HTTPError("Unavailable", 451);
  assert.strictEqual(formatStatusError(http, gettext), http.format("\n\n"));
});
