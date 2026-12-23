import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import { getProvider } from "../providers/index.js";
import type { IndicatorOptions } from "../settings.js";
import * as Intervals from "../intervals.js";

type Translate = (message: string) => string;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

function exactDuration(seconds: number, translate: Translate): string {
  const hours = Math.floor(seconds / SECONDS_PER_HOUR);
  const minutes = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const remainder = seconds % SECONDS_PER_MINUTE;
  const parts: string[] = [];
  if (hours > 0) {
    parts.push(`${hours} ${translate("hours")}`);
  }
  if (minutes > 0) {
    parts.push(`${minutes} ${translate("minutes")}`);
  }
  if (remainder > 0 || parts.length === 0) {
    parts.push(`${remainder} ${translate("seconds")}`);
  }
  return parts.join(" ");
}

export function cadenceEntry(
  options: IndicatorOptions,
  changed: () => void,
  translate: Translate,
): { row: Adw.ActionRow; providerChanged: () => void } {
  const row = new Adw.ActionRow({
    subtitle: translate("Empty means Auto"),
    title: translate("Update interval"),
  });
  const input = new Gtk.Entry({
    input_purpose: Gtk.InputPurpose.DIGITS,
    max_width_chars: 7,
    placeholder_text: translate("Auto"),
    text: options.update_interval?.toString() ?? "",
    tooltip_text: translate("Enter whole seconds from 5 to 86400, or leave empty for Auto."),
    valign: Gtk.Align.CENTER,
    width_chars: 6,
  });
  input.set_property("accessible-name", translate("Update interval in seconds; empty means Auto"));
  const unit = new Gtk.Label({ label: translate("seconds"), valign: Gtk.Align.CENTER });
  row.add_suffix(input);
  row.add_suffix(unit);

  const updateFeedback = (): void => {
    const minimum = getProvider(options.api).interval;
    const { update_interval: requested } = options;
    const effective = requested === undefined ? minimum : Math.max(minimum, requested);
    row.set_tooltip_text(
      `${translate("Provider minimum")} ${exactDuration(minimum, translate)}. ${translate("Requested effective lower bound")} ${exactDuration(effective, translate)}. ${translate("Shared URLs use the fastest subscriber cadence and may be delayed by contention.")}`,
    );
  };
  const updateValue = (): void => {
    const { text } = input;
    if (text === "") {
      delete options.update_interval;
      input.remove_css_class("error");
    } else if (/^[0-9]+$/u.test(text)) {
      const value = Number(text);
      if (
        Number.isSafeInteger(value) &&
        value >= Intervals.MINIMUM_INTERVAL_SECONDS &&
        value <= Intervals.MAXIMUM_INTERVAL_SECONDS
      ) {
        options.update_interval = value;
        input.remove_css_class("error");
      } else {
        options.update_interval = Number.NaN;
        input.add_css_class("error");
      }
    } else {
      options.update_interval = Number.NaN;
      input.add_css_class("error");
    }
    updateFeedback();
    changed();
  };
  input.connect("changed", updateValue);
  updateFeedback();
  return {
    providerChanged: updateFeedback,
    row,
  };
}
