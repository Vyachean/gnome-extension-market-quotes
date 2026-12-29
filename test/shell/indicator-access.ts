import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import type { MarketIndicator } from "../../src/market-indicator.js";

const UUID = "market-quotes@vyachean.github.io";

export type LiveIndicator = Pick<
  MarketIndicator,
  | "onUpdatePriceData"
  | "onUpdateError"
  | "onUpdateStale"
  | "onRefreshQueued"
  | "onScheduleChanged"
  | "options"
  | "setOptions"
>;

export function hasPriceUpdate(value: unknown): value is LiveIndicator {
  return (
    typeof value === "object" &&
    value !== null &&
    "onUpdatePriceData" in value &&
    typeof value.onUpdatePriceData === "function" &&
    "onUpdateError" in value &&
    typeof value.onUpdateError === "function" &&
    "onRefreshQueued" in value &&
    typeof value.onRefreshQueued === "function" &&
    "onUpdateStale" in value &&
    typeof value.onUpdateStale === "function" &&
    "options" in value &&
    "setOptions" in value
  );
}

/** The active packed-extension indicator at `index`, read from the real indicator collection. */
export function liveIndicator(index: number): LiveIndicator {
  const extension: unknown = Main.extensionManager.lookup(UUID).stateObj;
  assert(
    typeof extension === "object" && extension !== null && "indicatorCollection" in extension,
    "Indicator collection unavailable",
  );
  const collection: unknown = extension.indicatorCollection;
  assert(
    typeof collection === "object" &&
      collection !== null &&
      "indicators" in collection &&
      Array.isArray(collection.indicators),
    "Indicators unavailable",
  );
  const indicator: unknown = collection.indicators[index];
  assert(hasPriceUpdate(indicator), "Indicator update unavailable");
  return indicator;
}
