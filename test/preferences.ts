import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_ACTIVE_INDICATORS,
  MAX_CONFIGURATION_LENGTH,
  configurationWithinLimit,
  parseIndicator,
  previewIndicator,
} from "../src/settings.js";
import { MAX_SETTINGS_LENGTH } from "../src/validation.js";
import {
  canApplyDrafts,
  loadDrafts,
  moveDraft,
  newDraft,
  planSave,
  promoteOverflow,
  sameSettings,
  serializeDrafts,
} from "../src/prefs/drafts.js";
import { storeIndicators, type IndicatorStore } from "../src/prefs/settings-write.js";

await describe("preferences drafts", async () => {
  await it("uses fiat defaults for new indicators without rewriting legacy defaults", () => {
    const draft = newDraft();
    assert.equal(draft.options?.api, "coinbase");
    assert.equal(draft.options.base, "USD");
    assert.equal(draft.options.quote, "EUR");
    assert.equal(parseIndicator("{}").api, "bitstamp");
    assert.equal(parseIndicator("{}").base, "BTC");
  });

  await it("preserves untouched malformed and legacy rows exactly", () => {
    const original = ['{"api":"coinbase","coin":"BTC","currency":"GEL"}', "invalid JSON"];
    assert.deepEqual(serializeDrafts(loadDrafts(original)), original);
  });

  await it("reorders raw entries without normalizing them", () => {
    const drafts = loadDrafts(["invalid", '{"api":"coinbase"}']);
    assert.equal(moveDraft(drafts, 0, -1), false);
    assert.equal(moveDraft(drafts, 0, 1), true);
    assert.deepEqual(serializeDrafts(drafts), ['{"api":"coinbase"}', "invalid"]);
  });

  await it("validates edited rows before serialization", () => {
    const draft = newDraft();
    assert.ok(draft.options);
    draft.options.quote = "USD&x=1";
    assert.throws(() => serializeDrafts([draft]), /invalid currency symbol/u);
    draft.options.quote = "GEL";
    assert.match(serializeDrafts([draft])[0] ?? "", /"quote":"GEL"/u);
  });

  await it("checks edited formats without rewriting untouched legacy entries", () => {
    const legacy = '{"api":"coinbase","format":"{unknown}"}';
    const drafts = loadDrafts([legacy]);
    assert.equal(canApplyDrafts(drafts), true);
    assert.deepEqual(serializeDrafts(drafts), [legacy]);
    const draft = newDraft();
    assert.ok(draft.options);
    for (const format of ["{unknown}", "{v", "}", "{v!bad}", " "]) {
      draft.options.format = format;
      assert.equal(canApplyDrafts([draft]), false);
    }
    draft.options.format = "{{{b}}} {0.v}";
    assert.equal(canApplyDrafts([draft]), true);
    assert.match(previewIndicator(draft.options), /\{USD\}/u);
    draft.options.api = "paymium";
    assert.equal(canApplyDrafts([draft]), false);
  });

  await it("shows the updated locale currency symbol in the format preview", () => {
    const draft = newDraft();
    assert.ok(draft.options);
    draft.options.base = "BTC";
    draft.options.quote = "TRY";
    draft.options.format = "{bs}/{qs} {v}";
    assert.equal(
      previewIndicator(draft.options),
      `₿/₺ ${(123.45).toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`,
    );
  });

  await it("detects changes in order or values", () => {
    assert.equal(sameSettings(["a", "b"], ["a", "b"]), true);
    assert.equal(sameSettings(["a", "b"], ["b", "a"]), false);
    assert.equal(sameSettings(["a"], ["a", "b"]), false);
  });
});

await describe("reactive save planning", async () => {
  const saved = '{"api":"coinbase","base":"BTC","quote":"USD"}';
  const second = '{"api":"bitstamp","base":"ETH","quote":"EUR"}';

  await it("keeps an invalid edit at the exact stored raw while valid rows save", () => {
    const [first, other] = loadDrafts([saved, second]);
    assert.ok(first?.options);
    first.edited = true;
    first.options.quote = "US D";
    assert.ok(other?.options);
    other.edited = true;
    other.options.base = "SOL";
    const plan = planSave([first, other], []);
    assert.equal(plan.raws[0], saved);
    assert.equal(parseIndicator(plan.raws[1] ?? "").base, "SOL");
    assert.equal(plan.invalid.length, 1);
    assert.equal(plan.invalid[0], first);
  });

  await it("omits an invalid unsaved row without shifting saved rows", () => {
    const added = newDraft();
    assert.ok(added.options);
    added.options.quote = "";
    const plan = planSave([...loadDrafts([saved]), added], []);
    assert.deepEqual(plan.raws, [saved]);
    assert.equal(plan.invalid.length, 1);
  });

  await it("writes a new default row as a valid indicator", () => {
    const plan = planSave([newDraft()], []);
    assert.equal(plan.invalid.length, 0);
    assert.equal(parseIndicator(plan.raws[0] ?? "").api, "coinbase");
  });

  await it("does not alter untouched rows, legacy malformed bytes or overflow on save", () => {
    const legacy = '{"api":"coinbase","coin":"BTC","currency":"GEL"}';
    const overflow = ["overflow entry", '{"api":"paymium"}'];
    const original = [legacy, "invalid JSON"];
    const plan = planSave(loadDrafts(original), overflow);
    assert.deepEqual(plan.raws, [...original, ...overflow]);
    assert.deepEqual(
      plan.entries.map((entry) => entry.valid),
      [false, false],
    );
    assert.equal(plan.invalid.length, 0);
  });

  await it("writes a valid correction to a legacy row", () => {
    const [draft] = loadDrafts(['{"api":"coinbase","base":"BTC","quote":"GEL"}']);
    assert.ok(draft?.options);
    draft.edited = true;
    draft.options.quote = "TRY";
    assert.match(planSave([draft], []).raws[0] ?? "", /"quote":"TRY"/u);
  });

  await it("treats unchanged canonical rows as no-op writes", () => {
    const [raw = ""] = serializeDrafts([newDraft()]);
    const [draft] = loadDrafts([raw]);
    assert.ok(draft?.options);
    draft.edited = true;
    assert.equal(sameSettings(planSave([draft], []).raws, [raw]), true);
  });

  await it("plans reorder, remove and reset as explicit structural changes", () => {
    const drafts = loadDrafts([saved, second]);
    moveDraft(drafts, 0, 1);
    assert.deepEqual(planSave(drafts, []).raws, [second, saved]);
    drafts.splice(0, 1);
    assert.deepEqual(planSave(drafts, []).raws, [saved]);
    drafts[0] = newDraft();
    assert.equal(planSave(drafts, []).raws.length, 1);
    assert.equal(parseIndicator(planSave(drafts, []).raws[0] ?? "").base, "USD");
  });
});

/** Minimal GSettings stand-in recording each write attempt in order. */
function fakeStore(
  strvOk: boolean,
  firstRun: boolean,
  firstRunOk: boolean,
): { calls: string[]; store: IndicatorStore } {
  const calls: string[] = [];
  return {
    calls,
    store: {
      get_boolean: () => firstRun,
      set_boolean: (key, value) => {
        calls.push(`bool:${key}:${value}`);
        return firstRunOk;
      },
      set_strv: (key, value) => {
        calls.push(`strv:${key}:${value.length}`);
        return strvOk;
      },
    },
  };
}

await describe("overflow promotion and aggregate writes", async () => {
  const active = '{"api":"coinbase","base":"BTC","quote":"USD"}';

  await it("promotes preserved overflow into freed slots with exact stored bytes", () => {
    const drafts = loadDrafts(Array.from({ length: MAX_ACTIVE_INDICATORS - 1 }, () => active));
    const overflow = [' {"api": "coinbase", "base":"ETH","quote":"EUR"} ', "invalid JSON"];
    const remaining = promoteOverflow(drafts, overflow);
    assert.equal(drafts.length, MAX_ACTIVE_INDICATORS);
    assert.deepEqual(remaining, ["invalid JSON"]);
    assert.deepEqual(
      drafts
        .slice(-1)
        .map((draft) => ({ edited: draft.edited, raw: draft.raw, saved: draft.saved })),
      [{ edited: false, raw: overflow[0], saved: true }],
    );
    assert.deepEqual(serializeDrafts(drafts).slice(-1), [overflow[0]]);
    assert.deepEqual(planSave(drafts, remaining).raws, [
      ...Array.from({ length: MAX_ACTIVE_INDICATORS - 1 }, () => active),
      ...overflow,
    ]);
  });

  await it("keeps overflow inactive while the active list is full", () => {
    const drafts = loadDrafts(Array.from({ length: MAX_ACTIVE_INDICATORS }, () => active));
    assert.deepEqual(promoteOverflow(drafts, ["overflow"]), ["overflow"]);
    assert.equal(drafts.length, MAX_ACTIVE_INDICATORS);
  });

  await it("promotes only as many entries as there are free active slots", () => {
    const drafts = loadDrafts(Array.from({ length: MAX_ACTIVE_INDICATORS - 2 }, () => active));
    assert.deepEqual(promoteOverflow(drafts, ["a", "b", "c", "d"]), ["c", "d"]);
    assert.equal(drafts.length, MAX_ACTIVE_INDICATORS);
  });

  await it("clears first-run once after the aggregate write succeeds", () => {
    const { store, calls } = fakeStore(true, true, true);
    assert.equal(storeIndicators(store, [active]), "stored");
    assert.deepEqual(calls, ["strv:indicators:1", "bool:first-run:false"]);
  });

  await it("reports a partial write when only the first-run marker fails", () => {
    const { store, calls } = fakeStore(true, true, false);
    assert.equal(storeIndicators(store, [active]), "partial");
    assert.deepEqual(calls, ["strv:indicators:1", "bool:first-run:false"]);
  });

  await it("skips the first-run write when it is already cleared", () => {
    const { store, calls } = fakeStore(true, false, false);
    assert.equal(storeIndicators(store, [active]), "stored");
    assert.deepEqual(calls, ["strv:indicators:1"]);
  });

  await it("stores nothing and skips first-run when the aggregate is refused", () => {
    const { store, calls } = fakeStore(false, true, true);
    assert.equal(storeIndicators(store, [active]), "refused");
    assert.deepEqual(calls, ["strv:indicators:1"]);
  });
});

await describe("optional indicator cadence", async () => {
  await it("accepts bounded whole seconds and preserves Auto configurations", () => {
    assert.equal(parseIndicator("{}").update_interval, undefined);
    assert.equal(parseIndicator('{"update_interval":5}').update_interval, 5);
    assert.equal(
      parseIndicator(JSON.stringify({ update_interval: 86_400 })).update_interval,
      86_400,
    );
    for (const value of [4, 86_401, 1.5, "30", null]) {
      assert.throws(() => parseIndicator(JSON.stringify({ update_interval: value })));
    }
  });
});

await describe("configuration workload bounds", async () => {
  await it("enforces aggregate configuration boundaries", () => {
    const row = "x".repeat(MAX_SETTINGS_LENGTH);
    assert.equal(configurationWithinLimit(Array.from({ length: 32 }, () => row)), true);
    assert.equal(configurationWithinLimit([row, "x".repeat(MAX_SETTINGS_LENGTH + 1)]), true);
    assert.equal(configurationWithinLimit(["x".repeat(MAX_SETTINGS_LENGTH + 1), row]), true);
    assert.equal(configurationWithinLimit(["x".repeat(MAX_CONFIGURATION_LENGTH + 1)]), true);
    assert.equal(configurationWithinLimit([row], MAX_CONFIGURATION_LENGTH - row.length), true);
    assert.equal(configurationWithinLimit([row], MAX_CONFIGURATION_LENGTH - row.length + 1), false);
    assert.throws(() => parseIndicator(JSON.stringify({ format: "x".repeat(513) })));
  });
});
