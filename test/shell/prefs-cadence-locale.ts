import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import { assert } from "./assert.js";

export function checkCadenceLocale(
  widgets: Gtk.Widget[],
  translate: (message: string) => string,
): void {
  const cadenceInput = widgets.find(
    (widget): widget is Gtk.Entry =>
      widget instanceof Gtk.Entry && widget.placeholder_text === translate("Amount"),
  );
  const cadenceRow = widgets.find(
    (widget): widget is Adw.ActionRow =>
      widget instanceof Adw.ActionRow && widget.title === translate("Update interval"),
  );
  assert(cadenceInput !== undefined, "Localized cadence amount entry missing");
  const unit = widgets.find(
    (widget): widget is Gtk.DropDown =>
      widget instanceof Gtk.DropDown && widget.get_model()?.get_n_items() === 5,
  );
  assert(cadenceRow !== undefined, "Localized cadence row missing");
  assert(unit !== undefined, "Localized cadence unit selector missing");
  const unitNames = ["Default", "seconds", "minutes", "hours", "days"];
  for (const [index, name] of unitNames.entries()) {
    const item = unit.get_model()?.get_item(index);
    assert(item instanceof Gtk.StringObject, `Localized cadence unit ${name} missing`);
    assert(item.string === translate(name), `Cadence unit ${name} was not localized`);
    assert(item.string !== name, `Cadence unit ${name} remained untranslated`);
  }
  assert(
    cadenceInput.get_width() > 0 && cadenceInput.get_width() <= 180,
    "Localized cadence input geometry is too wide",
  );
  assert(
    unit.get_width() > 0 && unit.get_width() <= 220,
    "Localized cadence dropdown geometry is too wide",
  );
  assert(
    cadenceRow.get_width() > cadenceInput.get_width() && cadenceRow.get_width() > unit.get_width(),
    "Localized cadence controls exceed their row geometry",
  );
  assert(
    (cadenceRow.subtitle ?? "").includes(translate("Default")),
    "Visible localized provider default missing",
  );
  assert(
    !(cadenceRow.subtitle ?? "").includes(translate("Minimum")) &&
      !(cadenceRow.subtitle ?? "").includes(translate("Effective ≥")),
    "Cadence subtitle repeats the provider minimum or implies shared cadence",
  );
  assert(
    cadenceRow.tooltip_text?.includes(translate("Provider minimum")) === true &&
      cadenceRow.tooltip_text.includes(
        translate(
          "Shared URLs use the fastest subscriber cadence and may be delayed by contention.",
        ),
      ),
    "Cadence helper was not localized or initialized",
  );
}
