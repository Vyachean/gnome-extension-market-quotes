import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import { getProvider } from "../providers/index.js";
import type { IndicatorOptions } from "../settings.js";
import type { EditChanged } from "./drafts.js";
import {
  CADENCE_UNITS,
  chosenCadenceUnit,
  convertCadenceAmount,
  parseCadenceAmount,
} from "./cadence-utils.js";

type Translate = (message: string) => string;
const HOURS_UNIT_INDEX = 2;
const DAYS_UNIT_INDEX = 3;

function durationAbbreviation(index: number, translate: Translate): string {
  switch (index) {
    case DAYS_UNIT_INDEX: {
      return translate("d");
    }
    case HOURS_UNIT_INDEX: {
      return translate("h");
    }
    case 1: {
      return translate("min");
    }
    default: {
      return translate("s");
    }
  }
}

function cadenceInput(options: IndicatorOptions, translate: Translate): Gtk.Entry {
  const selectedUnit =
    options.update_interval === undefined ? 0 : chosenCadenceUnit(options.update_interval);
  const selectedUnitSeconds = CADENCE_UNITS[selectedUnit]?.seconds ?? 1;
  const amount =
    options.update_interval === undefined
      ? ""
      : String(options.update_interval / selectedUnitSeconds);
  const input = new Gtk.Entry({
    editable: options.update_interval !== undefined,
    input_purpose: Gtk.InputPurpose.DIGITS,
    max_width_chars: 7,
    placeholder_text: translate("Amount"),
    sensitive: options.update_interval !== undefined,
    text: amount,
    tooltip_text: translate("Enter a whole number in the selected unit."),
    valign: Gtk.Align.CENTER,
    width_chars: 6,
  });
  input.update_property([Gtk.AccessibleProperty.LABEL], [translate("Update interval amount")]);
  return input;
}

function cadenceUnit(selectedUnit: number, translate: Translate): Gtk.DropDown {
  const labels = [
    translate("Default"),
    translate("seconds"),
    translate("minutes"),
    translate("hours"),
    translate("days"),
  ];
  const unit = Gtk.DropDown.new_from_strings(labels);
  unit.set_name("cadence-unit-selector");
  unit.selected = selectedUnit;
  unit.set_tooltip_text(translate("Choose Default or a time unit."));
  unit.update_property([Gtk.AccessibleProperty.LABEL], [translate("Update interval unit")]);
  return unit;
}

function exactDuration(seconds: number, translate: Translate): string {
  let remainder = seconds;
  const parts: string[] = [];
  for (let index = CADENCE_UNITS.length - 1; index >= 0; index -= 1) {
    const unit = CADENCE_UNITS[index];
    if (unit !== undefined) {
      const count = Math.floor(remainder / unit.seconds);
      if (count > 0) {
        const abbreviation = durationAbbreviation(index, translate);
        parts.push(`${count} ${abbreviation}`);
        remainder %= unit.seconds;
      }
    }
  }
  return parts.join(" ") || `0 ${translate("s")}`;
}

function cadenceTooltip(options: IndicatorOptions, translate: Translate): string {
  const requested = options.update_interval;
  if (requested !== undefined && !Number.isFinite(requested)) {
    return `${translate("Enter a whole number in the selected unit.")} ${translate("Allowed range: 5 s–24 h.")}`;
  }
  const minimum = getProvider(options.api).interval;
  const rowRequest = requested === undefined ? minimum : Math.max(minimum, requested);
  return `${translate("Provider minimum")} ${exactDuration(minimum, translate)}. ${translate("Row request after provider minimum")} ${exactDuration(rowRequest, translate)}. ${translate("Shared URLs use the fastest subscriber cadence and may be delayed by contention.")}`;
}

function cadenceSubtitle(options: IndicatorOptions, translate: Translate): string {
  const minimum = getProvider(options.api).interval;
  const requested = options.update_interval;
  const parts = [`${translate("Default")} ${exactDuration(minimum, translate)}`];
  if (requested !== undefined && Number.isFinite(requested)) {
    parts.push(`${translate("Requested")} ${exactDuration(requested, translate)}`);
  }
  return parts.join(" · ");
}

export function cadenceEntry(
  options: IndicatorOptions,
  changed: EditChanged,
  translate: Translate,
): { row: Adw.ActionRow; providerChanged: () => void } {
  const row = new Adw.ActionRow({
    subtitle: cadenceSubtitle(options, translate),
    title: translate("Update interval"),
  });
  const selectedUnit =
    options.update_interval === undefined ? 0 : chosenCadenceUnit(options.update_interval);
  const input = cadenceInput(options, translate);
  const unit = cadenceUnit(options.update_interval === undefined ? 0 : selectedUnit + 1, translate);
  row.add_suffix(input);
  row.add_suffix(unit);

  const updateFeedback = (): void => {
    row.subtitle = cadenceSubtitle(options, translate);
    row.set_tooltip_text(cadenceTooltip(options, translate));
  };
  let changing = false;
  const updateValue = (immediate: boolean): void => {
    if (changing) {
      return;
    }
    if (unit.selected === 0) {
      delete options.update_interval;
      input.remove_css_class("error");
    } else {
      const value = parseCadenceAmount(input.text, unit.selected - 1);
      if (value === undefined) {
        options.update_interval = Number.NaN;
        input.add_css_class("error");
      } else {
        options.update_interval = value;
        input.remove_css_class("error");
      }
    }
    updateFeedback();
    changed(immediate);
  };
  input.connect("changed", () => {
    updateValue(false);
  });
  unit.connect("notify::selected", () => {
    const previous = options.update_interval;
    changing = true;
    input.editable = unit.selected !== 0;
    input.sensitive = unit.selected !== 0;
    if (unit.selected === 0) {
      input.text = "";
      delete options.update_interval;
      input.remove_css_class("error");
    } else {
      const current = previous ?? getProvider(options.api).interval;
      input.text = convertCadenceAmount(current, unit.selected - 1) ?? "";
    }
    changing = false;
    updateValue(true);
  });
  updateFeedback();
  return { providerChanged: updateFeedback, row };
}
