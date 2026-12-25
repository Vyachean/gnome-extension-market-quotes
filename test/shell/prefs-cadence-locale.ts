import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import { assert } from "./assert.js";
import { horizontalBounds } from "./layout-diagnostic.js";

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
      widget instanceof Gtk.DropDown && widget.get_name() === "cadence-unit-selector",
  );
  assert(cadenceRow !== undefined, "Localized cadence row missing");
  assert(unit !== undefined, "Localized cadence unit selector missing");
  // Abbreviated units in index order: seconds, minutes, hours, days.
  const unitAbbreviations = ["s", "min", "h", "d"];
  assert(
    unit.get_model()?.get_n_items() === unitAbbreviations.length,
    "Cadence unit count changed",
  );
  for (const [index, abbreviation] of unitAbbreviations.entries()) {
    const item = unit.get_model()?.get_item(index);
    assert(item instanceof Gtk.StringObject, `Localized cadence unit ${abbreviation} missing`);
    assert(
      item.string === translate(abbreviation),
      `Cadence unit ${abbreviation} was not localized`,
    );
  }
  assert(
    widgets.some(
      (widget) =>
        widget instanceof Gtk.Button &&
        widget.tooltip_text === translate("Reset to provider default"),
    ),
    "Localized cadence reset control missing",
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

export function checkCadenceLocaleGeometry(
  widgets: Gtk.Widget[],
  translate: (message: string) => string,
  content: Gtk.Widget,
  window: Gtk.Widget,
): void {
  const cadenceInput = widgets.find(
    (widget): widget is Gtk.Entry =>
      widget instanceof Gtk.Entry && widget.placeholder_text === translate("Amount"),
  );
  const cadenceRow = widgets.find(
    (widget): widget is Adw.ActionRow =>
      widget instanceof Adw.ActionRow && widget.title === translate("Update interval"),
  );
  const unit = widgets.find(
    (widget): widget is Gtk.DropDown =>
      widget instanceof Gtk.DropDown && widget.get_name() === "cadence-unit-selector",
  );
  assert(
    cadenceInput !== undefined && cadenceRow !== undefined && unit !== undefined,
    "Cadence controls missing for geometry check",
  );
  const entryBounds = horizontalBounds(cadenceInput, content);
  const unitBounds = horizontalBounds(unit, content);
  const rowBounds = horizontalBounds(cadenceRow, content);
  const detail = `width=${cadenceInput.get_width()} mapped=${cadenceInput.get_mapped()} row=${cadenceRow.get_width()} window=${window.get_width()} entryBounds=${entryBounds.left}-${entryBounds.right} unitWidth=${unit.get_width()} unitBounds=${unitBounds.left}-${unitBounds.right} rowBounds=${rowBounds.left}-${rowBounds.right}`;
  assert(
    cadenceInput.get_width() > 0 && cadenceInput.get_width() <= 180,
    `Localized cadence input geometry outside compact bounds: ${detail}`,
  );
  assert(
    unit.get_width() > 0 && unit.get_width() <= 220,
    `Localized cadence dropdown geometry outside compact bounds: ${detail}`,
  );
  assert(
    cadenceRow.get_width() > cadenceInput.get_width() && cadenceRow.get_width() > unit.get_width(),
    `Localized cadence controls exceed their row geometry: ${detail}`,
  );
  assert(
    [entryBounds, unitBounds, rowBounds].every(
      (bounds) => bounds.left >= 0 && bounds.right <= content.get_width(),
    ),
    `Localized cadence controls exceed horizontal content bounds: ${detail}`,
  );
  assert(
    window.get_width() > 0 && window.get_width() <= 480,
    `Localized cadence window too wide: ${detail}`,
  );
}
