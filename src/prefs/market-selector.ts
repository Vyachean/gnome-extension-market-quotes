import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import type { MarketCatalog } from "../providers/base-provider.js";
import type { IndicatorOptions } from "../settings.js";
import type { Translate } from "./indicator-editor.js";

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

const INDEX_NOT_FOUND = -1;

function selectionIndex(values: readonly string[], selected: string): number {
  const index = values.indexOf(selected);
  return index === INDEX_NOT_FOUND ? Gtk.INVALID_LIST_POSITION : index;
}

function createSyncGuard(): {
  active: () => boolean;
  begin: () => void;
  releaseAfterNotifications: () => void;
  dispose: () => void;
} {
  let syncing = false;
  let generation = 0;
  let idleSource: number | undefined;
  let disposed = false;
  return {
    active: () => syncing,
    begin: () => {
      syncing = true;
    },
    dispose: () => {
      disposed = true;
      if (idleSource !== undefined) {
        GLib.source_remove(idleSource);
        idleSource = undefined;
      }
    },
    releaseAfterNotifications: () => {
      generation += 1;
      if (idleSource !== undefined || disposed) {
        return;
      }
      const currentGeneration = generation;
      idleSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        idleSource = undefined;
        if (!disposed && currentGeneration === generation) {
          syncing = false;
        }
        return GLib.SOURCE_REMOVE;
      });
    },
  };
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
): { dispose: () => void; sync: () => void } {
  const disposed = { value: false };
  const syncGuard = createSyncGuard();
  baseDrop.connect("notify::selected", () => {
    if (syncGuard.active() || disposed.value) {
      return;
    }
    const base = bases[baseDrop.selected];
    if (base === undefined) {
      return;
    }
    syncGuard.begin();
    try {
      options.base = base;
      const quotes = quotesForBase(catalog, base);
      quoteDrop.set_model(Gtk.StringList.new(quotes));
      quoteDrop.selected = selectionIndex(quotes, options.quote);
      baseEntry.text = base;
      changed();
    } finally {
      syncGuard.releaseAfterNotifications();
    }
  });
  quoteDrop.connect("notify::selected", () => {
    if (syncGuard.active() || disposed.value) {
      return;
    }
    const selectedBase = bases[baseDrop.selected] ?? options.base;
    const quote = quotesForBase(catalog, selectedBase)[quoteDrop.selected];
    if (quote !== undefined) {
      options.quote = quote;
      quoteEntry.text = quote;
      changed();
    }
  });
  return {
    dispose: () => {
      disposed.value = true;
      syncGuard.dispose();
    },
    sync: () => {
      if (disposed.value) {
        return;
      }
      syncGuard.begin();
      try {
        baseDrop.selected = selectionIndex(bases, options.base);
        const quotes = quotesForBase(catalog, options.base);
        quoteDrop.set_model(Gtk.StringList.new(quotes));
        quoteDrop.selected = selectionIndex(quotes, options.quote);
      } finally {
        syncGuard.releaseAfterNotifications();
      }
    },
  };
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
  status.subtitle = catalog.exhaustive
    ? translate("Provider catalog loaded")
    : translate("Partial provider catalog loaded; manual values remain supported");
  if (stale) {
    status.subtitle = translate("Showing stale cached suggestions; manual values remain supported");
  }
  const bases = [...new Set(catalog.pairs.map((market) => market.base))].toSorted();
  const baseRow = new Adw.ActionRow({ title: translate("Suggested base"), use_markup: false });
  const baseDrop = new Gtk.DropDown({
    enable_search: true,
    hexpand: true,
    model: Gtk.StringList.new(bases),
    selected: selectionIndex(bases, options.base),
  });
  baseRow.add_suffix(baseDrop);
  const quoteRow = new Adw.ActionRow({ title: translate("Suggested quote"), use_markup: false });
  const quoteDrop = new Gtk.DropDown({
    enable_search: true,
    hexpand: true,
    model: Gtk.StringList.new(quotesForBase(catalog, options.base)),
    selected: selectionIndex(quotesForBase(catalog, options.base), options.quote),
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
