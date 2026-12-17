import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gio from "gi://Gio";
import type { IndicatorOptions } from "../settings.js";
import { getProvider } from "../providers/index.js";
import { loadProviderCatalog } from "./provider-catalog.js";
import { showMarketChoices } from "./market-selector.js";
import type { Translate } from "./indicator-editor.js";

function button(label: string, callback: () => void): Gtk.Button {
  const widget = new Gtk.Button({ label, valign: Gtk.Align.CENTER });
  widget.connect("clicked", callback);
  return widget;
}

function updateProviderStatus(
  load: Gtk.Button,
  status: Adw.ActionRow,
  provider: string,
  translate: Translate,
): void {
  load.sensitive = getProvider(provider).catalogUrl !== undefined;
  status.subtitle = load.sensitive
    ? translate("Provider changed. Load markets for the selected provider.")
    : translate("Market discovery is unavailable; enter currencies manually.");
}

function requestCatalog(
  key: string,
  base: string,
  cancellable: Gio.Cancellable,
  currentGeneration: number,
  generation: () => number,
  active: () => Gio.Cancellable | undefined,
  options: IndicatorOptions,
  row: Adw.ExpanderRow,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  load: Gtk.Button,
  status: Adw.ActionRow,
  translate: Translate,
): void {
  loadProviderCatalog(key, base, cancellable)
    .then(({ catalog, stale }) => {
      if (
        generation() === currentGeneration &&
        options.api === key &&
        options.base === base &&
        !cancellable.is_cancelled()
      ) {
        showMarketChoices(
          row,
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
    })
    .catch(() => {
      if (
        generation() === currentGeneration &&
        options.api === key &&
        options.base === base &&
        !cancellable.is_cancelled()
      ) {
        status.subtitle = translate(
          "Catalog unavailable. Enter currencies manually and apply normally.",
        );
      }
    })
    .finally(() => {
      if (generation() === currentGeneration && active() === cancellable) {
        load.sensitive = getProvider(options.api).catalogUrl !== undefined;
      }
    });
}

export function addMarketCatalogControls(
  row: Adw.ExpanderRow,
  options: IndicatorOptions,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  translate: Translate,
): { providerChanged: (provider: string) => void; dispose: () => void } {
  const status = new Adw.ActionRow({ title: translate("Market suggestions") });
  let generation = 0;
  let active: Gio.Cancellable | undefined;
  const load = button(translate("Load markets"), () => {
    generation += 1;
    const currentGeneration = generation;
    active?.cancel();
    const cancellable = new Gio.Cancellable();
    active = cancellable;
    const { api: key, base } = options;
    load.sensitive = false;
    status.subtitle = translate("Loading provider markets…");
    requestCatalog(
      key,
      base,
      cancellable,
      currentGeneration,
      () => generation,
      () => active,
      options,
      row,
      baseEntry,
      quoteEntry,
      changed,
      load,
      status,
      translate,
    );
  });
  load.sensitive = getProvider(options.api).catalogUrl !== undefined;
  status.subtitle = load.sensitive
    ? ""
    : translate("Market discovery is unavailable; enter currencies manually.");
  status.add_suffix(load);
  row.add_row(status);
  const providerChanged = (provider: string): void => {
    generation += 1;
    active?.cancel();
    active = undefined;
    updateProviderStatus(load, status, provider, translate);
  };
  baseEntry.connect("notify::text", () => {
    generation += 1;
    active?.cancel();
    active = undefined;
    load.sensitive = getProvider(options.api).catalogUrl !== undefined;
  });
  return {
    dispose: () => {
      generation += 1;
      active?.cancel();
      active = undefined;
    },
    providerChanged,
  };
}
