import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import { getProvider } from "../providers/index.js";
import type { IndicatorOptions } from "../settings.js";
import * as Intervals from "../intervals.js";

type Translate = (message: string) => string;
const UNITS = [
  { label: "seconds", seconds: 1 },
  { label: "minutes", seconds: 60 },
  { label: "hours", seconds: 3600 },
  { label: "days", seconds: 86_400 },
] as const;

function exactDuration(seconds: number, translate: Translate): string {
  const units = UNITS.toReversed();
  let remainder = seconds;
  const parts: string[] = [];
  for (const unit of units) {
    const count = Math.floor(remainder / unit.seconds);
    if (count > 0) {
      parts.push(`${count} ${translate(unit.label)}`);
      remainder %= unit.seconds;
    }
  }
  return parts.join(" ") || `0 ${translate("seconds")}`;
}

function chosenUnit(seconds: number): number {
  for (let index = UNITS.length - 1; index >= 0; index -= 1) {
    const unit = UNITS[index];
    if (unit !== undefined && seconds % unit.seconds === 0) {
      return index;
    }
  }
  return 0;
}

function cadenceTooltip(options: IndicatorOptions, translate: Translate): string {
  const requested = options.update_interval;
  if (requested !== undefined && !Number.isFinite(requested)) {
    return translate("Enter a whole number in the selected unit.");
  }
  const minimum = getProvider(options.api).interval;
  const effective = requested === undefined ? minimum : Math.max(minimum, requested);
  return `${translate("Provider minimum")} ${exactDuration(minimum, translate)}. ${translate("Requested effective lower bound")} ${exactDuration(effective, translate)}. ${translate("Shared URLs use the fastest subscriber cadence and may be delayed by contention.")}`;
}

function setCadenceValue(options: IndicatorOptions, input: Gtk.Entry, selected: number): void {
  if (selected === 0) {
    delete options.update_interval;
    input.remove_css_class("error");
    return;
  }
  const multiplier = UNITS[selected - 1]?.seconds;
  const { text } = input;
  const parsed = /^[0-9]+$/u.test(text) ? Number(text) : Number.NaN;
  const value = multiplier === undefined ? Number.NaN : parsed * multiplier;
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
}

function cadenceSubtitle(options: IndicatorOptions, translate: Translate): string {
  const minimum = getProvider(options.api).interval;
  const requested = options.update_interval;
  const effective =
    requested === undefined || !Number.isFinite(requested) ? minimum : Math.max(minimum, requested);
  return `${translate("Default")} · ${exactDuration(minimum, translate)}. ${translate("Provider minimum")}; ${translate("effective lower bound")} ${exactDuration(effective, translate)}. ${translate("Shared URLs use the fastest subscriber cadence and may be delayed by contention.")}`;
}

export function cadenceEntry(
  options: IndicatorOptions,
  changed: () => void,
  translate: Translate,
): { row: Adw.ActionRow; providerChanged: () => void } {
  const row = new Adw.ActionRow({
    subtitle: cadenceSubtitle(options, translate),
    title: translate("Update interval"),
  });
  const selectedUnit =
    options.update_interval === undefined ? 0 : chosenUnit(options.update_interval);
  const selectedUnitSeconds = UNITS[selectedUnit]?.seconds ?? 1;
  const amount =
    options.update_interval === undefined
      ? ""
      : String(options.update_interval / selectedUnitSeconds);
  const input = new Gtk.Entry({
    input_purpose: Gtk.InputPurpose.DIGITS,
    max_width_chars: 7,
    placeholder_text: translate("Amount"),
    text: amount,
    tooltip_text: translate("Enter a whole number in the selected unit."),
    valign: Gtk.Align.CENTER,
    width_chars: 6,
  });
  input.update_property([Gtk.AccessibleProperty.LABEL], [translate("Update interval amount")]);
  const labels = [translate("Default"), ...UNITS.map((unit) => translate(unit.label))];
  const unit = Gtk.DropDown.new_from_strings(labels);
  unit.selected = options.update_interval === undefined ? 0 : selectedUnit + 1;
  unit.set_tooltip_text(translate("Choose Default or a time unit."));
  unit.update_property([Gtk.AccessibleProperty.LABEL], [translate("Update interval unit")]);
  row.add_suffix(input);
  row.add_suffix(unit);

  const updateFeedback = (): void => {
    row.subtitle = cadenceSubtitle(options, translate);
    row.set_tooltip_text(cadenceTooltip(options, translate));
  };
  let changing = false;
  const updateValue = (): void => {
    if (changing) {
      return;
    }
    const { selected } = unit;
    setCadenceValue(options, input, selected);
    updateFeedback();
    changed();
  };
  input.connect("changed", updateValue);
  unit.connect("notify::selected", () => {
    const previous = unit.selected;
    if (previous === 0) {
      input.text = "";
    } else {
      const multiplier = UNITS[previous - 1]?.seconds;
      const current = options.update_interval;
      changing = true;
      input.text =
        multiplier !== undefined &&
        current !== undefined &&
        Number.isFinite(current) &&
        current % multiplier === 0
          ? String(current / multiplier)
          : "";
      changing = false;
    }
    updateValue();
  });
  updateFeedback();
  return { providerChanged: updateFeedback, row };
}
