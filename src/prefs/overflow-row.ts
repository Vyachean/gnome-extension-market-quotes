import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type { Translate } from "./indicator-editor.js";

/** Explicit repair row for saved entries beyond the active limit; nothing is removed automatically. */
export function overflowRow(translate: Translate, onRemove: () => void): Adw.ActionRow {
  const row = new Adw.ActionRow({
    subtitle: translate(
      "These raw entries are preserved. Remove them explicitly to repair the configuration limit.",
    ),
    title: translate("Inactive saved indicators"),
  });
  const remove = new Gtk.Button({
    label: translate("Remove inactive entries"),
    valign: Gtk.Align.CENTER,
  });
  remove.add_css_class("destructive-action");
  remove.connect("clicked", onRemove);
  row.add_suffix(remove);
  return row;
}
