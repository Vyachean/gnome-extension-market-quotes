import Adw from "gi://Adw";
import { getProvider } from "../providers/index.js";
import type { IndicatorOptions } from "../settings.js";
import * as Intervals from "../intervals.js";

type Translate = (message: string) => string;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

function label(seconds: number, translate: Translate): string {
  if (seconds >= SECONDS_PER_HOUR) {
    return `${Math.round(seconds / SECONDS_PER_HOUR)} ${translate("hours")}`;
  }
  if (seconds >= SECONDS_PER_MINUTE) {
    return `${Math.round(seconds / SECONDS_PER_MINUTE)} ${translate("minutes")}`;
  }
  return `${seconds} ${translate("seconds")}`;
}

function entry(title: string, value: string, changed: (text: string) => void): Adw.EntryRow {
  const row = new Adw.EntryRow({ text: value, title, use_markup: false });
  row.connect("notify::text", () => {
    changed(row.text);
  });
  return row;
}

export function cadenceEntry(
  options: IndicatorOptions,
  changed: () => void,
  translate: Translate,
): Adw.EntryRow {
  const cadence = entry(
    "Update interval",
    options.update_interval?.toString() ?? "Auto",
    (text) => {
      const value = text.trim().toLowerCase();
      const parsed = value === "auto" || value === "" ? undefined : Number(value);
      if (
        parsed !== undefined &&
        (!Number.isInteger(parsed) ||
          parsed < Intervals.MINIMUM_INTERVAL_SECONDS ||
          parsed > Intervals.MAXIMUM_INTERVAL_SECONDS)
      ) {
        options.update_interval = Number.NaN;
        cadence.add_css_class("error");
        cadence.set_tooltip_text(
          translate("Enter Auto or a whole number of seconds from 5 to 86400."),
        );
        changed();
        return;
      }
      cadence.remove_css_class("error");
      if (parsed === undefined) {
        delete options.update_interval;
      } else {
        options.update_interval = parsed;
      }
      const minimum = getProvider(options.api).interval;
      const effective = Math.max(minimum, parsed ?? minimum);
      cadence.set_tooltip_text(
        translate(
          "Provider minimum: {minimum}; effective cadence: {effective}. Shared URLs use the fastest subscriber cadence.",
        )
          .replace("{minimum}", label(minimum, translate))
          .replace("{effective}", label(effective, translate)),
      );
      changed();
    },
  );
  cadence.title = translate("Update interval");
  return cadence;
}
