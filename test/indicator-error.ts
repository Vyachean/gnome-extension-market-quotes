import { it } from "node:test";
import * as assert from "node:assert";
import { createContextualError, ERROR_MESSAGES } from "../src/api-service-utils.js";
import {
  formatQuotePopup,
  formatQuotePopupDetails,
  formatStatusError,
  MAX_ERROR_LENGTH,
  quoteStatus,
} from "../src/indicator-display.js";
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
  assert.strictEqual(status(false, false, "loading"), "Last known rate · updating now");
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

await it("formats one provider pair with elapsed receipt age and an estimated scheduled update", () => {
  const receipt = new Date(10_000);
  const snapshot = {
    cadence: 3_600_000,
    cooldownIn: 0,
    deadlineIn: 900_000,
    dueIn: 0,
    inFlight: false,
    online: true,
    queued: false,
    restored: false,
  };
  const text = formatQuotePopup(
    "Coinbase BTC/USD",
    { hasError: false, hasRate: true, refresh: "idle", stale: false },
    receipt,
    undefined,
    undefined,
    (value) => value,
    snapshot,
    610_000,
  );
  assert.match(text, /^Coinbase BTC\/USD\n/u);
  assert.equal(text.includes("BTC/USD · BTC/USD"), false);
  assert.match(text, /Updated 10 min ago\nEarliest attempt ≈15 min/u);
  assert.doesNotMatch(text, /Rate is current|Receipt time|Last successful update/u);
  const details = formatQuotePopupDetails(
    receipt,
    new Date("2026-12-29T00:00:00Z"),
    createContextualError(new Error("diagnostic fixture")),
    (value) => value,
  );
  assert.match(details[0] ?? "", /^Receipt time:/u);
  assert.match(details[1] ?? "", /^Reference rate date: 2026-12-29$/u);
  assert.match(details[2] ?? "", /diagnostic fixture/u);
  const offlineSchedule = {
    cadence: snapshot.cadence,
    cooldownIn: snapshot.cooldownIn,
    deadlineIn: snapshot.deadlineIn,
    dueIn: snapshot.dueIn,
    inFlight: snapshot.inFlight,
    online: false,
    queued: snapshot.queued,
    restored: snapshot.restored,
  };
  const offline = formatQuotePopup(
    "Coinbase BTC/USD",
    { hasError: false, hasRate: false, refresh: "offline", stale: false },
    undefined,
    undefined,
    undefined,
    (value) => value,
    offlineSchedule,
    610_000,
  );
  assert.match(offline, /No valid rate; conversion unavailable/u);
  assert.doesNotMatch(offline, /Updated|attempt/u);
});

await it("does not invent an ETA for an active request or queued work", () => {
  const schedule = {
    cadence: 21_600_000,
    cooldownIn: 0,
    deadlineIn: 0,
    dueIn: 0,
    inFlight: true,
    online: true,
    queued: false,
    restored: false,
  };
  const active = formatQuotePopup(
    "Coinbase USD/GEL",
    { hasError: false, hasRate: true, refresh: "loading", stale: false },
    new Date(1),
    undefined,
    undefined,
    (value) => value,
    schedule,
    1,
  );
  assert.match(active, /updating now/u);
  assert.match(active, /Last known rate · updating now\nUpdated <1 min ago/u);
  assert.doesNotMatch(active, /Earliest attempt/u);
  const queued = formatQuotePopup(
    "Coinbase USD/GEL",
    { hasError: false, hasRate: true, refresh: "queued", stale: false },
    new Date(1),
    undefined,
    undefined,
    (value) => value,
    {
      cadence: schedule.cadence,
      cooldownIn: schedule.cooldownIn,
      deadlineIn: schedule.deadlineIn,
      dueIn: schedule.dueIn,
      inFlight: false,
      online: schedule.online,
      queued: true,
      restored: schedule.restored,
    },
    1,
  );
  assert.match(queued, /refresh queued/u);
  assert.match(queued, /Last known rate · refresh queued\nUpdated <1 min ago/u);
  assert.doesNotMatch(queued, /Earliest attempt/u);
  const waiting = formatQuotePopup(
    "Coinbase USD/GEL",
    { hasError: false, hasRate: true, refresh: "waiting", stale: false },
    new Date(1),
    undefined,
    undefined,
    (value) => value,
    {
      cadence: schedule.cadence,
      cooldownIn: schedule.cooldownIn,
      deadlineIn: schedule.deadlineIn,
      dueIn: schedule.dueIn,
      inFlight: false,
      online: schedule.online,
      queued: schedule.queued,
      restored: schedule.restored,
      waiting: true,
    },
    1,
  );
  assert.match(waiting, /Last known rate · waiting for update/u);
  assert.match(waiting, /Last known rate · waiting for update\nUpdated <1 min ago/u);
  assert.doesNotMatch(waiting, /Earliest attempt/u);
});

await it("keeps cooldown visible and uses its earliest scheduler opportunity", () => {
  const popup = formatQuotePopup(
    "Provider",
    { hasError: true, hasRate: true, refresh: "cooldown", stale: true },
    new Date(1),
    undefined,
    new Error("rate limited"),
    (value) => value,
    {
      cadence: 3_600_000,
      cooldownIn: 300_000,
      deadlineIn: 0,
      dueIn: 0,
      inFlight: false,
      online: true,
      queued: false,
      restored: false,
    },
    1,
  );
  assert.match(popup, /waiting for provider cooldown/u);
  assert.match(popup, /Earliest attempt ≈5 min/u);
});

await it("uses translated duration templates and message order", () => {
  const translations: Readonly<Record<string, string>> = {
    "%d h": "h %d",
    "%d h %d min": "h %d y min %d",
    "%d min": "min %d",
    "Earliest attempt ≈%s": "próximo intento ≈%s",
    "Updated %s ago": "hace %s",
  };
  const translated = (value: string): string => translations[value] ?? value;
  const text = formatQuotePopup(
    "Provider",
    { hasError: false, hasRate: true, refresh: "idle", stale: false },
    new Date(10_000),
    undefined,
    undefined,
    translated,
    {
      cadence: 60_000,
      cooldownIn: 0,
      deadlineIn: 0,
      dueIn: 120_000,
      inFlight: false,
      online: true,
      queued: false,
      restored: false,
    },
    610_000,
  );
  assert.match(text, /hace min 10\npróximo intento ≈min 2/u);
});

await it("floors elapsed age, rounds estimates up, and waits when no schedule is known", () => {
  const common = {
    cooldownIn: 0,
    deadlineIn: 0,
    dueIn: 0,
    inFlight: false,
    online: true,
    queued: false,
    restored: false,
  };
  const schedule = (cadence: number, dueIn = 0): typeof common & { cadence: number } => ({
    cadence,
    cooldownIn: common.cooldownIn,
    deadlineIn: common.deadlineIn,
    dueIn,
    inFlight: common.inFlight,
    online: common.online,
    queued: common.queued,
    restored: common.restored,
  });
  const age = formatQuotePopup(
    "Provider",
    { hasError: false, hasRate: true, refresh: "idle", stale: false },
    new Date(1),
    undefined,
    undefined,
    (value) => value,
    schedule(60_000),
    2,
  );
  assert.match(age, /Updated <1 min ago/u);
  const estimate = formatQuotePopup(
    "Provider",
    { hasError: false, hasRate: true, refresh: "idle", stale: false },
    undefined,
    undefined,
    undefined,
    (value) => value,
    schedule(1, 3_241_000),
    2,
  );
  assert.match(estimate, /Earliest attempt ≈55 min/u);
  const unknownSchedule = formatQuotePopup(
    "Provider",
    { hasError: false, hasRate: true, refresh: "idle", stale: false },
    undefined,
    undefined,
    undefined,
    (value) => value,
    schedule(3_600_000),
    2,
  );
  assert.match(unknownSchedule, /Last known rate · waiting for update/u);
  assert.doesNotMatch(unknownSchedule, /0 minutes|Rate is current/u);
});
