import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gio from "gi://Gio";
import type { IndicatorOptions } from "../settings.js";
import { getProvider } from "../providers/index.js";
import { loadProviderCatalog } from "./provider-catalog.js";
import { showMarketChoices } from "./market-selector.js";
import type { Translate } from "./indicator-editor.js";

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

function connectBaseEdit(
  baseEntry: Adw.EntryRow,
  options: IndicatorOptions,
  load: Gtk.Button,
  status: Adw.ActionRow,
  translate: Translate,
  hasActiveLoad: () => boolean,
  cancelActiveLoad: () => void,
): void {
  baseEntry.connect("notify::text", () => {
    if (!getProvider(options.api).catalogBaseConditioned || !hasActiveLoad()) {
      return;
    }
    cancelActiveLoad();
    load.sensitive = getProvider(options.api).catalogUrl !== undefined;
    status.subtitle = translate(
      "Base changed. Load suggestions again for the selected base, or enter currencies manually.",
    );
  });
}

function requestCatalog(
  key: string,
  base: string,
  baseConditioned: boolean,
  cancellable: Gio.Cancellable,
  currentGeneration: number,
  generation: () => number,
  active: () => Gio.Cancellable | undefined,
  clearActive: (cancellable: Gio.Cancellable) => void,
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
        (!baseConditioned || options.base.trim().toUpperCase() === base.trim().toUpperCase()) &&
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
        (!baseConditioned || options.base.trim().toUpperCase() === base.trim().toUpperCase()) &&
        !cancellable.is_cancelled()
      ) {
        status.subtitle = translate(
          "Catalog unavailable. Enter currencies manually and apply normally.",
        );
      }
    })
    .finally(() => {
      if (active() === cancellable) {
        clearActive(cancellable);
        load.sensitive = getProvider(options.api).catalogUrl !== undefined;
      }
    });
}

interface CatalogControlState {
  generation: number;
  active: Gio.Cancellable | undefined;
}

function startCatalogLoad(
  state: CatalogControlState,
  options: IndicatorOptions,
  row: Adw.ExpanderRow,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  load: Gtk.Button,
  status: Adw.ActionRow,
  translate: Translate,
): void {
  state.generation += 1;
  const currentGeneration = state.generation;
  state.active?.cancel();
  const cancellable = new Gio.Cancellable();
  state.active = cancellable;
  const { api: key, base } = options;
  load.sensitive = false;
  status.subtitle = translate("Loading provider markets…");
  requestCatalog(
    key,
    base,
    getProvider(key).catalogBaseConditioned,
    cancellable,
    currentGeneration,
    () => state.generation,
    () => state.active,
    (completed) => {
      if (state.active === completed) {
        state.active = undefined;
      }
    },
    options,
    row,
    baseEntry,
    quoteEntry,
    changed,
    load,
    status,
    translate,
  );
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
  const state: CatalogControlState = { active: undefined, generation: 0 };
  const load = new Gtk.Button({ label: translate("Load markets"), valign: Gtk.Align.CENTER });
  load.connect("clicked", () => {
    startCatalogLoad(state, options, row, baseEntry, quoteEntry, changed, load, status, translate);
  });
  load.sensitive = getProvider(options.api).catalogUrl !== undefined;
  status.subtitle = load.sensitive
    ? ""
    : translate("Market discovery is unavailable; enter currencies manually.");
  status.add_suffix(load);
  row.add_row(status);
  const providerChanged = (provider: string): void => {
    state.generation += 1;
    state.active?.cancel();
    state.active = undefined;
    updateProviderStatus(load, status, provider, translate);
  };
  connectBaseEdit(
    baseEntry,
    options,
    load,
    status,
    translate,
    () => state.active !== undefined,
    () => {
      state.generation += 1;
      state.active?.cancel();
      state.active = undefined;
    },
  );
  return {
    dispose: () => {
      state.generation += 1;
      state.active?.cancel();
      state.active = undefined;
    },
    providerChanged,
  };
}
