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

function unitName(index: number, translate: Translate): string {
  switch (index) {
    case DAYS_UNIT_INDEX: {
      return translate("days");
    }
    case HOURS_UNIT_INDEX: {
      return translate("hours");
    }
    case 1: {
      return translate("minutes");
    }
    default: {
      return translate("seconds");
    }
  }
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

interface CadenceControls {
  readonly row: Adw.ActionRow;
  readonly input: Gtk.Entry;
  readonly unit: Gtk.DropDown;
  readonly reset: Gtk.Button;
}

/** Compact amount entry, abbreviated unit selector and a native reset-to-default button. */
function cadenceControls(translate: Translate): CadenceControls {
  const row = new Adw.ActionRow({ title: translate("Update interval") });
  const input = new Gtk.Entry({
    input_purpose: Gtk.InputPurpose.DIGITS,
    max_width_chars: 6,
    placeholder_text: translate("Amount"),
    tooltip_text: translate("Enter a whole number in the selected unit."),
    valign: Gtk.Align.CENTER,
    width_chars: 5,
  });
  input.update_property([Gtk.AccessibleProperty.LABEL], [translate("Update interval amount")]);
  const labels = CADENCE_UNITS.map((_unit, index) => durationAbbreviation(index, translate));
  const unit = Gtk.DropDown.new_from_strings(labels);
  unit.set_name("cadence-unit-selector");
  unit.valign = Gtk.Align.CENTER;
  unit.update_property([Gtk.AccessibleProperty.LABEL], [translate("Update interval unit")]);
  const reset = new Gtk.Button({
    icon_name: "edit-undo-symbolic",
    tooltip_text: translate("Reset to provider default"),
    valign: Gtk.Align.CENTER,
  });
  reset.update_property([Gtk.AccessibleProperty.LABEL], [translate("Reset to provider default")]);
  row.add_suffix(input);
  row.add_suffix(unit);
  row.add_suffix(reset);
  return { input, reset, row, unit };
}

/** Full unit name for the abbreviated selector: shown as tooltip and as accessible description. */
function describeUnit(unit: Gtk.DropDown, translate: Translate): void {
  const name = unitName(unit.selected, translate);
  unit.set_tooltip_text(name);
  unit.update_property([Gtk.AccessibleProperty.DESCRIPTION], [name]);
}

/** Refreshes the subtitle, tooltips and reset sensitivity from the stored options. */
function updateCadenceFeedback(
  options: IndicatorOptions,
  controls: CadenceControls,
  translate: Translate,
): void {
  const { reset, row, unit } = controls;
  row.subtitle = cadenceSubtitle(options, translate);
  row.set_tooltip_text(cadenceTooltip(options, translate));
  reset.sensitive = options.update_interval !== undefined;
  describeUnit(unit, translate);
}

/** Stores the typed amount in the chosen unit, or marks it invalid while keeping the raw text. */
function commitCadenceAmount(
  options: IndicatorOptions,
  controls: CadenceControls,
  translate: Translate,
  changed: EditChanged,
  immediate: boolean,
): void {
  const { input, unit } = controls;
  const value = parseCadenceAmount(input.text, unit.selected);
  if (value === undefined) {
    options.update_interval = Number.NaN;
    input.add_css_class("error");
  } else {
    options.update_interval = value;
    input.remove_css_class("error");
  }
  updateCadenceFeedback(options, controls, translate);
  changed(immediate);
}

/**
 * Wires the row to the indicator options. With no stored override the controls show the provider
 * default without writing it; typing or a unit change stores an override, and reset removes it.
 */
function bindCadence(
  options: IndicatorOptions,
  changed: EditChanged,
  translate: Translate,
  controls: CadenceControls,
): () => void {
  const { input, reset, unit } = controls;
  let changing = false;
  const withoutFeedback = (update: () => void): void => {
    changing = true;
    try {
      update();
    } finally {
      changing = false;
    }
  };
  const providerDefault = (): number => getProvider(options.api).interval;
  // Shows a seconds value in the controls exactly; never writes the options.
  const showSeconds = (seconds: number): void => {
    withoutFeedback(() => {
      unit.selected = chosenCadenceUnit(seconds);
      input.text = convertCadenceAmount(seconds, unit.selected) ?? "";
      input.remove_css_class("error");
    });
    updateCadenceFeedback(options, controls, translate);
  };
  const showStored = (): void => {
    showSeconds(options.update_interval ?? providerDefault());
  };
  showStored();
  input.connect("changed", () => {
    if (!changing) {
      commitCadenceAmount(options, controls, translate, changed, false);
    }
  });
  unit.connect("notify::selected", () => {
    if (changing) {
      describeUnit(unit, translate);
      return;
    }
    // Convert the current value exactly; an inexact conversion stays invalid and keeps feedback.
    const current = options.update_interval ?? providerDefault();
    withoutFeedback(() => {
      input.text = convertCadenceAmount(current, unit.selected) ?? "";
    });
    commitCadenceAmount(options, controls, translate, changed, true);
  });
  reset.connect("clicked", () => {
    delete options.update_interval;
    showStored();
    changed(true);
  });
  return () => {
    if (options.update_interval === undefined) {
      showStored();
    } else {
      updateCadenceFeedback(options, controls, translate);
    }
  };
}

export function cadenceEntry(
  options: IndicatorOptions,
  changed: EditChanged,
  translate: Translate,
): { row: Adw.ActionRow; providerChanged: () => void } {
  const controls = cadenceControls(translate);
  const providerChanged = bindCadence(options, changed, translate, controls);
  return { providerChanged, row: controls.row };
}
