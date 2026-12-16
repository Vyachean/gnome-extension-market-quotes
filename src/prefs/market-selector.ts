import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type { MarketCatalog } from "../providers/base-provider.js";
import type { IndicatorOptions } from "../settings.js";
import type { Translate } from "./indicator-editor.js";

const previousSelectors = new WeakMap<
  IndicatorOptions,
  { rows: Gtk.Widget[]; status: Adw.ActionRow }
>();

export function hideMarketChoices(options: IndicatorOptions, translate: Translate): void {
  const previous = previousSelectors.get(options);
  if (previous === undefined) {
    return;
  }
  for (const widget of previous.rows) {
    widget.set_visible(false);
  }
  previous.status.subtitle = translate("Provider changed. Load markets for the selected provider.");
  previousSelectors.delete(options);
}

function quotesForBase(catalog: MarketCatalog, base: string): string[] {
  const values = [
    ...new Set(
      catalog.pairs.filter((market) => market.base === base).map((market) => market.quote),
    ),
  ].toSorted();
  return values;
}

export function showMarketChoices(
  editor: Adw.ExpanderRow,
  catalog: MarketCatalog,
  stale: boolean,
  options: IndicatorOptions,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  status: Adw.ActionRow,
  translate: Translate,
): void {
  hideMarketChoices(options, translate);
  status.subtitle = translate(
    catalog.exhaustive
      ? "Provider catalog loaded"
      : "Partial provider catalog loaded; manual values remain supported",
  );
  if (stale) {
    status.subtitle = translate("Showing stale cached suggestions; manual values remain supported");
  }
  const bases = [...new Set(catalog.pairs.map((market) => market.base))].toSorted();
  const baseRow = new Adw.ActionRow({ title: translate("Suggested base"), use_markup: false });
  const baseDrop = new Gtk.DropDown({
    enable_search: true,
    hexpand: true,
    model: Gtk.StringList.new(bases),
    selected: Math.max(0, bases.indexOf(options.base)),
  });
  baseRow.add_suffix(baseDrop);
  const quoteRow = new Adw.ActionRow({ title: translate("Suggested quote"), use_markup: false });
  const quoteDrop = new Gtk.DropDown({
    enable_search: true,
    hexpand: true,
    model: Gtk.StringList.new(quotesForBase(catalog, options.base)),
  });
  quoteRow.add_suffix(quoteDrop);
  baseDrop.connect("notify::selected", () => {
    const base = bases[baseDrop.selected];
    if (base === undefined) {
      return;
    }
    const nextQuotes = quotesForBase(catalog, base);
    quoteDrop.set_model(Gtk.StringList.new(nextQuotes));
    options.base = base;
    baseEntry.text = base;
    quoteEntry.text = nextQuotes[0] ?? options.quote;
    options.quote = quoteEntry.text;
    changed();
  });
  quoteDrop.connect("notify::selected", () => {
    const selectedBase = bases[baseDrop.selected] ?? options.base;
    const quote = quotesForBase(catalog, selectedBase)[quoteDrop.selected];
    if (quote !== undefined) {
      options.quote = quote;
      quoteEntry.text = quote;
      changed();
    }
  });
  editor.add_row(baseRow);
  editor.add_row(quoteRow);
  previousSelectors.set(options, { rows: [baseRow, quoteRow], status });
}
