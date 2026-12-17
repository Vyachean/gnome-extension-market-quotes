import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type { MarketCatalog, ProviderSuggestions } from "../providers/base-provider.js";
import type { IndicatorOptions } from "../settings.js";
import type { Translate } from "./indicator-editor.js";
import { baseQuoteStatus } from "./base-quote-status.js";

const previousSelectors = new WeakMap<
  IndicatorOptions,
  {
    editor: Adw.ExpanderRow;
    rows: Gtk.Widget[];
    status: Adw.ActionRow;
    sync: () => void;
    dispose: () => void;
  }
>();

export function syncMarketChoices(options: IndicatorOptions): void {
  previousSelectors.get(options)?.sync();
}

export function hideMarketChoices(options: IndicatorOptions, translate: Translate): void {
  const previous = previousSelectors.get(options);
  if (previous === undefined) {
    return;
  }
  for (const widget of previous.rows) {
    previous.editor.remove(widget);
  }
  previous.dispose();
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
function choices(values: readonly string[], placeholder: string): string[] {
  return [placeholder, ...values];
}
const INDEX_NOT_FOUND = -1;
function selectionIndex(values: readonly string[], selected: string): number {
  const index = values.indexOf(selected);
  return index === INDEX_NOT_FOUND ? 0 : index + 1;
}
function modelMatches(dropdown: Gtk.DropDown, values: readonly string[]): boolean {
  const model = dropdown.get_model();
  if (!(model instanceof Gtk.StringList) || model.get_n_items() !== values.length) {
    return false;
  }
  return values.every((value, index) => model.get_string(index) === value);
}

function updateQuoteModel(
  dropdown: Gtk.DropDown,
  quotes: readonly string[],
  placeholder: string,
  selectedQuote: string,
): void {
  const quoteChoices = choices(quotes, placeholder);
  if (!modelMatches(dropdown, quoteChoices)) {
    dropdown.set_model(Gtk.StringList.new(quoteChoices));
  }
  dropdown.selected = selectionIndex(quotes, selectedQuote);
}

function withSyncGuard(syncing: { value: boolean }, update: () => void): void {
  const previous = syncing.value;
  syncing.value = true;
  try {
    update();
  } finally {
    syncing.value = previous;
  }
}

function connectSelectorEvents(
  catalog: MarketCatalog,
  bases: readonly string[],
  options: IndicatorOptions,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  baseDrop: Gtk.DropDown,
  quoteDrop: Gtk.DropDown,
  placeholder: string,
): { dispose: () => void; sync: () => void } {
  const disposed = { value: false };
  const syncing = { value: false };
  baseDrop.connect("notify::selected", () => {
    if (disposed.value || syncing.value) {
      return;
    }
    const base = bases[baseDrop.selected - 1];
    if (base === undefined) {
      return;
    }
    withSyncGuard(syncing, () => {
      options.base = base;
      const quotes = quotesForBase(catalog, base);
      updateQuoteModel(quoteDrop, quotes, placeholder, options.quote);
      baseEntry.text = base;
      changed();
    });
  });
  quoteDrop.connect("notify::selected", () => {
    if (disposed.value || syncing.value) {
      return;
    }
    const selectedBase = bases[baseDrop.selected - 1] ?? options.base;
    const quote = quotesForBase(catalog, selectedBase)[quoteDrop.selected - 1];
    if (quote !== undefined) {
      withSyncGuard(syncing, () => {
        options.quote = quote;
        quoteEntry.text = quote;
        changed();
      });
    }
  });
  return {
    dispose: () => {
      disposed.value = true;
    },
    sync: () => {
      if (disposed.value) {
        return;
      }
      withSyncGuard(syncing, () => {
        baseDrop.selected = selectionIndex(bases, options.base);
        const quotes = quotesForBase(catalog, options.base);
        updateQuoteModel(quoteDrop, quotes, placeholder, options.quote);
      });
    },
  };
}

function syncBaseQuoteChoices(
  options: IndicatorOptions,
  catalog: Extract<ProviderSuggestions, { kind: "base-quotes" }>,
  dropdown: Gtk.DropDown,
  placeholder: string,
  status: Adw.ActionRow,
  stale: boolean,
  translate: Translate,
): void {
  const matches = options.base.trim().toUpperCase() === catalog.base;
  const values = matches ? choices(catalog.quotes, placeholder) : [placeholder];
  if (!modelMatches(dropdown, values)) {
    dropdown.set_model(Gtk.StringList.new(values));
  }
  dropdown.selected = matches ? selectionIndex(catalog.quotes, options.quote) : 0;
  status.subtitle = baseQuoteStatus(matches, stale, translate);
}

function showBaseQuoteChoices(
  editor: Adw.ExpanderRow,
  catalog: Extract<ProviderSuggestions, { kind: "base-quotes" }>,
  stale: boolean,
  options: IndicatorOptions,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  status: Adw.ActionRow,
  translate: Translate,
): void {
  hideMarketChoices(options, translate);
  const placeholder = translate("Manual value");
  const row = new Adw.ActionRow({ title: translate("Suggested quote"), use_markup: false });
  const dropdown = new Gtk.DropDown({
    enable_search: true,
    hexpand: true,
    model: Gtk.StringList.new(choices(catalog.quotes, placeholder)),
    selected: selectionIndex(catalog.quotes, options.quote),
  });
  row.add_suffix(dropdown);
  const state = { disposed: false };
  const syncGuard = { value: false };
  dropdown.connect("notify::selected", () => {
    if (state.disposed || syncGuard.value || options.base.trim().toUpperCase() !== catalog.base) {
      return;
    }
    const quote = catalog.quotes[dropdown.selected - 1];
    if (quote !== undefined) {
      withSyncGuard(syncGuard, () => {
        options.quote = quote;
        quoteEntry.text = quote;
        changed();
      });
    }
  });
  editor.add_row(row);
  previousSelectors.set(options, {
    dispose: () => {
      state.disposed = true;
    },
    editor,
    rows: [row],
    status,
    sync: () => {
      if (!state.disposed) {
        withSyncGuard(syncGuard, () => {
          syncBaseQuoteChoices(options, catalog, dropdown, placeholder, status, stale, translate);
        });
      }
    },
  });
  withSyncGuard(syncGuard, () => {
    syncBaseQuoteChoices(options, catalog, dropdown, placeholder, status, stale, translate);
  });
}

function showPairChoices(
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
  status.subtitle = catalog.exhaustive
    ? translate("Provider catalog loaded")
    : translate("Partial provider catalog loaded; manual values remain supported");
  if (stale) {
    status.subtitle = translate("Showing stale cached suggestions; manual values remain supported");
  }
  const bases = [...new Set(catalog.pairs.map((market) => market.base))].toSorted();
  const placeholder = translate("Manual value");
  const initialQuotes = quotesForBase(catalog, options.base);
  const baseRow = new Adw.ActionRow({ title: translate("Suggested base"), use_markup: false });
  const baseDrop = new Gtk.DropDown({
    enable_search: true,
    hexpand: true,
    model: Gtk.StringList.new(choices(bases, placeholder)),
    selected: selectionIndex(bases, options.base),
  });
  baseRow.add_suffix(baseDrop);
  const quoteRow = new Adw.ActionRow({ title: translate("Suggested quote"), use_markup: false });
  const quoteDrop = new Gtk.DropDown({
    enable_search: true,
    hexpand: true,
    model: Gtk.StringList.new(choices(initialQuotes, placeholder)),
    selected: selectionIndex(initialQuotes, options.quote),
  });
  quoteRow.add_suffix(quoteDrop);
  const selectorEvents = connectSelectorEvents(
    catalog,
    bases,
    options,
    baseEntry,
    quoteEntry,
    changed,
    baseDrop,
    quoteDrop,
    placeholder,
  );
  editor.add_row(baseRow);
  editor.add_row(quoteRow);
  const selectorState = Object.assign(selectorEvents, {
    editor,
    rows: [baseRow, quoteRow],
    status,
  });
  previousSelectors.set(options, selectorState);
}

export function showMarketChoices(
  editor: Adw.ExpanderRow,
  catalog: ProviderSuggestions,
  stale: boolean,
  options: IndicatorOptions,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  status: Adw.ActionRow,
  translate: Translate,
): void {
  if (catalog.kind === "base-quotes") {
    showBaseQuoteChoices(editor, catalog, stale, options, quoteEntry, changed, status, translate);
    return;
  }
  showPairChoices(
    editor,
    catalog,
    stale,
    options,
    baseEntry,
    quoteEntry,
    changed,
    status,
    translate,
  );
}
