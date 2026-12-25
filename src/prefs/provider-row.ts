import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Pango from "gi://Pango";

import {
  translateProviderClass,
  translateProviderClassDescription,
} from "./provider-class-labels.js";
import { providerDataClass } from "./provider-classification.js";
import { getProvider, Providers } from "../providers/index.js";
import type { IndicatorOptions } from "../settings.js";
import type { EditChanged } from "./drafts.js";
import type { Translate } from "./indicator-editor.js";

/** Longest data-type name in characters before ellipsis; keeps popup width independent of translation length. */
const MAX_CLASS_CHARS = 36;

/** Short name and full description for a provider key; empty for unknown keys. */
function classText(
  key: string | undefined,
  translate: Translate,
): { label: string; description: string } {
  const dataClass = key === undefined ? undefined : providerDataClass(key);
  if (dataClass === undefined) {
    return { description: "", label: "" };
  }
  return {
    description: translateProviderClassDescription(dataClass, translate),
    label: translateProviderClass(dataClass, translate),
  };
}

/** Popup items show the provider name with its short data-type name; the full description is the tooltip. */
function providerListFactory(
  keys: readonly string[],
  translate: Translate,
): Gtk.SignalListItemFactory {
  const factory = new Gtk.SignalListItemFactory();
  factory.connect("setup", (_factory, listItem) => {
    if (!(listItem instanceof Gtk.ListItem)) {
      return;
    }
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, valign: Gtk.Align.CENTER });
    const title = new Gtk.Label({
      ellipsize: Pango.EllipsizeMode.END,
      halign: Gtk.Align.START,
      max_width_chars: MAX_CLASS_CHARS,
      xalign: 0,
    });
    const subtitle = new Gtk.Label({
      ellipsize: Pango.EllipsizeMode.END,
      halign: Gtk.Align.START,
      max_width_chars: MAX_CLASS_CHARS,
      xalign: 0,
    });
    subtitle.add_css_class("dim-label");
    subtitle.add_css_class("caption");
    box.append(title);
    box.append(subtitle);
    listItem.set_child(box);
  });
  factory.connect("bind", (_factory, listItem) => {
    if (!(listItem instanceof Gtk.ListItem)) {
      return;
    }
    const key = keys[listItem.get_position()];
    const box = listItem.get_child();
    const title = box?.get_first_child();
    const subtitle = box?.get_last_child();
    if (key === undefined) {
      return;
    }
    const { description, label } = classText(key, translate);
    if (title instanceof Gtk.Label) {
      title.label = getProvider(key).apiName;
    }
    if (subtitle instanceof Gtk.Label) {
      subtitle.label = label;
      subtitle.tooltip_text = description;
      subtitle.update_property([Gtk.AccessibleProperty.DESCRIPTION], [description]);
    }
  });
  return factory;
}

/** Provider selector: the closed row shows the short data-type name, with the full description as tooltip. */
export function providerRow(
  options: IndicatorOptions,
  translate: Translate,
  changed: EditChanged,
  providerChanged: (previous: string) => void,
): Adw.ComboRow {
  const keys = Object.keys(Providers).filter(
    (key) => options.api === key || (key !== "huobi" && !getProvider(key).retired),
  );
  const row = new Adw.ComboRow({
    model: Gtk.StringList.new(keys.map((key) => getProvider(key).apiName)),
    selected: keys.indexOf(options.api),
    title: translate("Provider"),
  });
  // One line in the closed row; the full description stays available as tooltip and accessible text.
  const showClass = (index: number): void => {
    const { description, label } = classText(keys[index], translate);
    row.subtitle = label;
    row.subtitle_lines = 1;
    row.tooltip_text = description;
    row.update_property([Gtk.AccessibleProperty.DESCRIPTION], [description]);
  };
  showClass(row.selected);
  row.list_factory = providerListFactory(keys, translate);
  row.connect("notify::selected", () => {
    showClass(row.selected);
    const selected = keys[row.selected];
    if (selected !== undefined) {
      const previous = options.api;
      options.api = selected;
      providerChanged(previous);
      changed(true);
    }
  });
  return row;
}
