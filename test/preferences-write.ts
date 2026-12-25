import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { storageRefusal, type IndicatorWriteAccess } from "../src/prefs/settings-write.js";

/** GSettings stand-in whose only writable keys are the listed ones; first-run is always set. */
function writableAccess(writable: readonly string[]): IndicatorWriteAccess {
  return {
    get_boolean: () => true,
    is_writable: (key) => writable.includes(key),
    set_boolean: () => true,
    set_strv: () => true,
  };
}

function identityTranslate(message: string): string {
  return message;
}

const row = '{"api":"coinbase","base":"BTC","quote":"USD"}';

await describe("storage refusal", async () => {
  await it("refuses a write when the aggregate or pending first-run key is read-only", () => {
    assert.equal(
      storageRefusal(writableAccess(["indicators", "first-run"]), [row], identityTranslate),
      undefined,
    );
    assert.match(
      storageRefusal(writableAccess(["indicators"]), [row], identityTranslate) ?? "",
      /not writable/u,
    );
    assert.match(
      storageRefusal(writableAccess(["first-run"]), [row], identityTranslate) ?? "",
      /not writable/u,
    );
  });
});
