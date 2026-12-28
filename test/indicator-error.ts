import { it } from "node:test";
import * as assert from "node:assert";
import { createContextualError, ERROR_MESSAGES } from "../src/api-service-utils.js";
import {
  formatQuotePopup,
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
  assert.match(text, /Last successful update: 10 minutes ago/u);
  assert.match(text, /Estimated earliest next attempt: 15 minutes/u);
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
  assert.match(offline, /Offline; updates resume when connected/u);
  assert.match(offline, /Next update: when connected/u);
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
  assert.doesNotMatch(active, /Estimated earliest/u);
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
  assert.doesNotMatch(queued, /Estimated earliest/u);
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
  assert.doesNotMatch(waiting, /Estimated earliest/u);
});

await it("uses translated duration templates and message order", () => {
  const translations: Readonly<Record<string, string>> = {
    "%d hours": "horas %d",
    "%d hours and %d minutes": "horas %d y minutos %d",
    "%d minutes": "minutos %d",
    "Estimated earliest next attempt: %s": "próximo intento estimado en %s",
    "Last successful update: %s ago": "hace %s desde el éxito",
    "Receipt time": "Hora de recepción",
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
  assert.match(text, /hace minutos 10 desde el éxito/u);
  assert.match(text, /próximo intento estimado en minutos 2/u);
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
  assert.match(age, /Last successful update: less than a minute ago/u);
  const estimate = formatQuotePopup(
    "Provider",
    { hasError: false, hasRate: true, refresh: "idle", stale: false },
    undefined,
    undefined,
    undefined,
    (value) => value,
    schedule(1, 1),
    2,
  );
  assert.match(estimate, /Estimated earliest next attempt: 1 minute/u);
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

await it("keeps the Russian no-value cooldown message distinct from a retained quote", () => {
  const translated = quoteStatus(
    { hasError: false, hasRate: false, refresh: "cooldown", stale: false },
    (text) => (text === "Waiting for provider cooldown" ? "Ожидание паузы провайдера" : text),
  );
  assert.equal(translated, "Ожидание паузы провайдера");
  assert.doesNotMatch(translated, /Последний известный курс/u);
});
