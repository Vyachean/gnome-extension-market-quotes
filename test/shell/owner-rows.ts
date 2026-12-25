import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { parseIndicator, type IndicatorOptions } from "../../src/settings.js";

/** Path to the JSON artifact written by the GTK preferences smoke after its owner cadence edits. */
export const OWNER_ROWS_ENV = "MARKET_QUOTES_OWNER_ROWS_FILE";

/**
 * Returns the raw row with one field edited: the change is applied to a freshly parsed copy, so
 * unrelated fields keep their exact validated values.
 */
export function editedRow(raw: string, change: (options: IndicatorOptions) => void): string {
  const options = parseIndicator(raw);
  change(options);
  return JSON.stringify(options);
}

/** Reads the exact raw GSettings rows [BTC/USD, USD/GEL] that the GTK test persisted. */
export function readOwnerRows(): [string, string] {
  const path = GLib.getenv(OWNER_ROWS_ENV);
  if (path === null || path === "") {
    throw new Error("Owner rows artifact path missing");
  }
  const [, bytes] = Gio.File.new_for_path(path).load_contents(null);
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(parsed) || parsed.length !== 2) {
    throw new TypeError("Owner rows artifact must contain exactly two rows");
  }
  const first: unknown = parsed[0];
  const second: unknown = parsed[1];
  if (typeof first !== "string" || typeof second !== "string") {
    throw new TypeError("Owner rows artifact rows must be strings");
  }
  return [first, second];
}
