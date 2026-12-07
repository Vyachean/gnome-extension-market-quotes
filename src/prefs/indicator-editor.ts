import Adw from "gi://Adw";
import Gtk from "gi://Gtk";

import { tooltipText } from "../format/format.js";
import { getProvider, Providers } from "../providers/index.js";
import type { IndicatorOptions } from "../settings.js";
import type { IndicatorDraft } from "./drafts.js";

export type Translate = (message: string) => string;

interface EditorActions {
  readonly changed: () => void;
  readonly move: (offset: -1 | 1) => void;
  readonly remove: () => void;
  readonly reset: () => void;
}

function button(label: string, callback: () => void): Gtk.Button {
  const widget = new Gtk.Button({ label, valign: Gtk.Align.CENTER });
  widget.connect("clicked", callback);
  return widget;
}

function entry(
  title: string,
  value: string,
  changed: (text: string) => void,
): Adw.EntryRow {
  const row = new Adw.EntryRow({ text: value, title, use_markup: false });
  row.connect("changed", () => {
    changed(row.text);
  });
  return row;
}

function providerRow(
  options: IndicatorOptions,
  translate: Translate,
  changed: () => void,
): Adw.ComboRow {
  const keys = Object.keys(Providers).filter((key) => key !== "huobi" || options.api === key);
  const row = new Adw.ComboRow({
    model: Gtk.StringList.new(keys.map((key) => getProvider(key).apiName)),
    selected: keys.indexOf(options.api),
    title: translate("Provider"),
  });
  row.connect("notify::selected", () => {
    const selected = keys[row.selected];
    if (selected !== undefined) {
      options.api = selected;
      changed();
    }
  });
  return row;
}

function controls(
  index: number,
  count: number,
  actions: EditorActions,
  translate: Translate,
): Adw.ActionRow {
  const row = new Adw.ActionRow({ title: translate("Indicator order") });
  const up = button(translate("Move up"), () => {
    actions.move(-1);
  });
  const down = button(translate("Move down"), () => {
    actions.move(1);
  });
  up.sensitive = index > 0;
  down.sensitive = index < count - 1;
  const remove = button(translate("Remove"), actions.remove);
  remove.add_css_class("destructive-action");
  row.add_suffix(up);
  row.add_suffix(down);
  row.add_suffix(remove);
  return row;
}

function addFields(
  row: Adw.ExpanderRow,
  options: IndicatorOptions,
  changed: () => void,
  translate: Translate,
): void {
  row.add_row(providerRow(options, translate, changed));
  row.add_row(entry(translate("Base"), options.base, (text) => {
    options.base = text.trim();
    changed();
  }));
  row.add_row(entry(translate("Quote"), options.quote, (text) => {
    options.quote = text.trim();
    changed();
  }));
  const format = entry(translate("Format"), options.format, (text) => {
    options.format = text;
    changed();
  });
  format.set_tooltip_markup(tooltipText(translate));
  row.add_row(format);
  const show = new Adw.SwitchRow({
    active: options.show_change,
    title: translate("Show Change"),
  });
  show.connect("notify::active", () => {
    options.show_change = show.active;
    changed();
  });
  row.add_row(show);
}

export function indicatorEditor(
  draft: IndicatorDraft,
  index: number,
  count: number,
  actions: EditorActions,
  translate: Translate,
): Adw.ExpanderRow {
  const options = draft.options;
  const row = new Adw.ExpanderRow({
    title: options === undefined
      ? translate("Invalid indicator configuration")
      : getProvider(options.api).getLabel(options),
    use_markup: false,
  });
  row.add_row(controls(index, count, actions, translate));
  if (options === undefined) {
    row.subtitle = translate("Saved data is preserved until you explicitly reset or remove it.");
    const reset = new Adw.ActionRow({ title: translate("Reset invalid configuration") });
    reset.add_suffix(button(translate("Reset"), actions.reset));
    row.add_row(reset);
    return row;
  }
  const help = new Adw.ActionRow({ title: translate("Help"), use_markup: false });
  const link = new Gtk.LinkButton({ label: translate("API Docs"), valign: Gtk.Align.CENTER });
  const updateLink = (): void => {
    const document = getProvider(options.api).apiDocs[0];
    const uri = document?.[1];
    link.visible = uri !== undefined;
    if (uri !== undefined) {
      link.uri = uri;
    }
  };
  help.add_suffix(link);
  const changed = (): void => {
    updateLink();
    draft.edited = true;
    row.title = getProvider(options.api).getLabel(options);
    actions.changed();
  };
  addFields(row, options, changed, translate);
  updateLink();
  row.add_row(help);
  return row;
}
