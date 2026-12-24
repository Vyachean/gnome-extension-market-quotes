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
  assert(cadenceRow !== undefined, "Localized cadence row missing");
  assert(
    (cadenceRow.subtitle ?? "").includes(translate("Default")),
    "Visible localized provider default missing",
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
