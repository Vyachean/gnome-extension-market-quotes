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

export function addMarketCatalogControls(
  row: Adw.ExpanderRow,
  options: IndicatorOptions,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
  changed: () => void,
  translate: Translate,
): (provider: string) => void {
  const status = new Adw.ActionRow({ title: translate("Market suggestions") });
  let generation = 0;
  let active: Gio.Cancellable | undefined;
  const load = button(translate("Load markets"), () => {
    generation += 1;
    const currentGeneration = generation;
    active?.cancel();
    const cancellable = new Gio.Cancellable();
    active = cancellable;
    const key = options.api;
    load.sensitive = false;
    status.subtitle = translate("Loading provider markets…");
    loadProviderCatalog(key, cancellable)
      .then(({ catalog, stale }) => {
        if (
          generation === currentGeneration &&
          options.api === key &&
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
          generation === currentGeneration &&
          options.api === key &&
          !cancellable.is_cancelled()
        ) {
          status.subtitle = translate(
            "Catalog unavailable. Enter currencies manually and apply normally.",
          );
        }
      })
      .finally(() => {
        if (generation === currentGeneration && active === cancellable) {
          load.sensitive = getProvider(options.api).catalogUrl !== undefined;
        }
      });
  });
  load.sensitive = getProvider(options.api).catalogUrl !== undefined;
  status.subtitle = load.sensitive
    ? ""
    : translate("Market discovery is unavailable; enter currencies manually.");
  status.add_suffix(load);
  row.add_row(status);
  return (provider: string): void => {
    generation += 1;
    active?.cancel();
    active = undefined;
    updateProviderStatus(load, status, provider, translate);
  };
}
