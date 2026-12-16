import Adw from "gi://Adw";
import Gtk from "gi://Gtk";

import { translateDocumentation } from "./documentation-labels.js";
import { tooltipText } from "../format/format.js";
import { getProvider, Providers } from "../providers/index.js";
import { previewIndicator, type IndicatorOptions } from "../settings.js";
import { MOVE_DOWN, MOVE_UP, type IndicatorDraft, type MoveDirection } from "./drafts.js";
import Gio from "gi://Gio";
import { cancelProviderCatalogRequest, loadProviderCatalog } from "./provider-catalog.js";
import { hideMarketChoices, showMarketChoices } from "./market-selector.js";

export type Translate = (message: string) => string;

interface EditorActions {
  readonly changed: () => void;
  readonly move: (offset: MoveDirection) => void;
  readonly remove: () => void;
  readonly reset: () => void;
}

function button(label: string, callback: () => void): Gtk.Button {
  const widget = new Gtk.Button({ label, valign: Gtk.Align.CENTER });
  widget.connect("clicked", callback);
  return widget;
}

function entry(title: string, value: string, changed: (text: string) => void): Adw.EntryRow {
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
  row.connect("notify::selected", () => {
    const selected = keys[row.selected];
    if (selected !== undefined) {
      const previous = options.api;
      options.api = selected;
      providerChanged(previous);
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
    actions.move(MOVE_UP);
  });
  const down = button(translate("Move down"), () => {
    actions.move(MOVE_DOWN);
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

function addCatalogFields(
  row: Adw.ExpanderRow,
  options: IndicatorOptions,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  translate: Translate,
): void {
  const catalogStatus = new Adw.ActionRow({ title: translate("Market suggestions") });
  const loadMarkets = button(translate("Load markets"), () => {
    loadMarkets.sensitive = false;
    catalogStatus.subtitle = translate("Loading provider markets…");
    const key = options.api;
    const cancellable = new Gio.Cancellable();
    loadProviderCatalog(key, cancellable)
      .then(({ catalog, stale }) => {
        if (options.api !== key) {
          return;
        }
        showMarketChoices(
          row,
          catalog,
          stale,
          options,
          baseEntry,
          quoteEntry,
          changed,
          catalogStatus,
          translate,
        );
      })
      .catch(() => {
        if (options.api === key) {
          catalogStatus.subtitle = translate(
            "Catalog unavailable. Enter currencies manually and apply normally.",
          );
        }
      })
      .finally(() => {
        loadMarkets.sensitive = true;
      });
  });
  const activeProvider = getProvider(options.api);
  loadMarkets.sensitive = activeProvider.catalogUrl !== undefined;
  if (!loadMarkets.sensitive) {
    catalogStatus.subtitle = translate(
      "Market discovery is unavailable; enter currencies manually.",
    );
  }
  catalogStatus.add_suffix(loadMarkets);
  row.add_row(catalogStatus);
}

function addFields(
  row: Adw.ExpanderRow,
  options: IndicatorOptions,
  changed: () => void,
  translate: Translate,
): void {
  row.add_row(
    providerRow(options, translate, changed, (previous) => {
      cancelProviderCatalogRequest(previous);
      hideMarketChoices(options, translate);
    }),
  );
  const baseEntry = entry(translate("Base"), options.base, (text) => {
    options.base = text.trim();
    changed();
  });
  row.add_row(baseEntry);
  const quoteEntry = entry(translate("Quote"), options.quote, (text) => {
    options.quote = text.trim();
    changed();
  });
  row.add_row(quoteEntry);
  addCatalogFields(row, options, baseEntry, quoteEntry, changed, translate);
  const format = entry(translate("Format"), options.format, (text) => {
    options.format = text;
    changed();
  });
  format.set_tooltip_text(tooltipText(translate));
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

function updateProviderStatus(
  row: Adw.ExpanderRow,
  options: IndicatorOptions,
  translate: Translate,
): void {
  if (getProvider(options.api).retired) {
    row.subtitle = translate("Provider is no longer supported. Select another provider.");
    row.add_css_class("error");
  } else {
    row.subtitle = "";
    row.remove_css_class("error");
  }
}

function updatePreview(
  row: Adw.ExpanderRow,
  preview: Adw.ActionRow,
  options: IndicatorOptions,
  translate: Translate,
): void {
  row.title = getProvider(options.api).getLabel(options);
  updateProviderStatus(row, options, translate);
  try {
    preview.subtitle = previewIndicator(options);
  } catch {
    preview.subtitle = "";
    if (!getProvider(options.api).retired) {
      row.subtitle = translate("Check the indicator values and format.");
      row.add_css_class("error");
    }
  }
}

export function indicatorEditor(
  draft: IndicatorDraft,
  index: number,
  count: number,
  actions: EditorActions,
  translate: Translate,
): Adw.ExpanderRow {
  const { options } = draft;
  const row = new Adw.ExpanderRow({
    title:
      options === undefined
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
  const preview = new Adw.ActionRow({
    title: translate("Format preview (example)"),
    use_markup: false,
  });
  const help = new Adw.ActionRow({ title: translate("Help"), use_markup: false });
  const links = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, valign: Gtk.Align.CENTER });
  let displayedProvider: string | undefined;
  const updateLinks = (): void => {
    if (displayedProvider === options.api) {
      return;
    }
    displayedProvider = options.api;
    let child = links.get_first_child();
    while (child !== null) {
      links.remove(child);
      child = links.get_first_child();
    }
    for (const [label, uri] of getProvider(options.api).apiDocs) {
      if (label !== undefined && uri !== undefined) {
        links.append(new Gtk.LinkButton({ label: translateDocumentation(label, translate), uri }));
      }
    }
  };
  help.add_suffix(links);
  const changed = (): void => {
    updateLinks();
    draft.edited = true;
    updatePreview(row, preview, options, translate);
    actions.changed();
  };
  addFields(row, options, changed, translate);
  updatePreview(row, preview, options, translate);
  updateLinks();
  row.add_row(preview);
  row.add_row(help);
  return row;
}
