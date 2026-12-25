import Adw from "gi://Adw";
import Gtk from "gi://Gtk";

import { translateProviderClass } from "./provider-class-labels.js";
import { providerDataClass } from "./provider-classification.js";
import { getProvider, Providers } from "../providers/index.js";
import type { IndicatorOptions } from "../settings.js";
import type { EditChanged } from "./drafts.js";
import type { Translate } from "./indicator-editor.js";

/** Popup items show the provider name with its data-type description on a second line. */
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
    const title = new Gtk.Label({ halign: Gtk.Align.START, xalign: 0 });
    const subtitle = new Gtk.Label({ halign: Gtk.Align.START, xalign: 0 });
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
    const dataClass = providerDataClass(key);
    if (title instanceof Gtk.Label) {
      title.label = getProvider(key).apiName;
    }
    if (subtitle instanceof Gtk.Label) {
      subtitle.label = dataClass === undefined ? "" : translateProviderClass(dataClass, translate);
    }
  });
  return factory;
}

/** Provider selector: the closed row shows the data-type description as its subtitle. */
export function providerRow(
  options: IndicatorOptions,
  translate: Translate,
  changed: EditChanged,
  providerChanged: (previous: string) => void,
): Adw.ComboRow {
  const keys = Object.keys(Providers).filter(
    (key) => options.api === key || (key !== "huobi" && !getProvider(key).retired),
  );
  const classLabel = (index: number): string => {
    const key = keys[index];
    const dataClass = key === undefined ? undefined : providerDataClass(key);
    return dataClass === undefined ? "" : translateProviderClass(dataClass, translate);
  };
  const row = new Adw.ComboRow({
    model: Gtk.StringList.new(keys.map((key) => getProvider(key).apiName)),
    selected: keys.indexOf(options.api),
    title: translate("Provider"),
  });
  row.subtitle = classLabel(row.selected);
  row.list_factory = providerListFactory(keys, translate);
  row.connect("notify::selected", () => {
    row.subtitle = classLabel(row.selected);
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
