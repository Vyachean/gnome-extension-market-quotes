import type Adw from "gi://Adw";
import type Gio from "gi://Gio";
import type Gtk from "gi://Gtk";
import type { IndicatorOptions } from "../settings.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import type { Translate } from "./indicator-editor.js";
import { showCatalogStatus } from "./inline-market-completion-ui.js";

export type CompletionFieldName = "base" | "quote";

export interface CompletionField {
  readonly field: CompletionFieldName;
  readonly list: Gtk.ListBox;
  readonly status: Gtk.Label;
  readonly popover: Gtk.Popover;
  readonly row: Adw.EntryRow;
  suggestionsButton: Gtk.Button;
  readonly suggestionsActionLabel: string;
  focused: boolean;
  dismissed: boolean;
}

export interface CompletionContext {
  readonly fields: CompletionField[];
  readonly options: IndicatorOptions;
  readonly translate: Translate;
  catalog: ProviderSuggestions | undefined;
  catalogStale: boolean;
  active: Gio.Cancellable | undefined;
  generation: number;
  debounce: number;
  requestKey: string | undefined;
  disposed: boolean;
}

export function showLoadedCatalogStatus(context: CompletionContext): void {
  if (context.catalog !== undefined) {
    showCatalogStatus(
      context.fields,
      context.catalog,
      context.catalogStale,
      context.options.base,
      context.translate,
    );
  }
}

export function clearCompletionDetails(context: CompletionContext): void {
  for (const field of context.fields) {
    field.status.label = "";
    field.status.set_tooltip_text(null);
    field.suggestionsButton.set_tooltip_text(field.suggestionsActionLabel);
  }
}
