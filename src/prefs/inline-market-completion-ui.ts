import type Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import type { IndicatorOptions } from "../settings.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { catalogCandidates } from "./catalog-candidates.js";
import { baseQuoteStatus, pairCatalogStatus } from "./base-quote-status.js";
import type { Translate } from "./indicator-editor.js";

const MAX_SUGGESTIONS = 30;

export interface SuggestionField {
  readonly focused: boolean;
  readonly dismissed: boolean;
  readonly field: "base" | "quote";
  readonly list: Gtk.ListBox;
  readonly status: Gtk.Label;
  readonly popover: Gtk.Popover;
  readonly row: Adw.EntryRow;
}

const SUGGESTIONS_HEIGHT = 240;

export function createFieldPopover(row: Adw.EntryRow): {
  list: Gtk.ListBox;
  popover: Gtk.Popover;
  status: Gtk.Label;
} {
  const popover = new Gtk.Popover({ autohide: true, has_arrow: false });
  const list = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.SINGLE });
  const status = new Gtk.Label({
    halign: Gtk.Align.START,
    margin_bottom: 6,
    margin_end: 8,
    margin_start: 8,
    margin_top: 6,
    wrap: true,
  });
  const scroller = new Gtk.ScrolledWindow({
    max_content_height: SUGGESTIONS_HEIGHT,
    min_content_height: 0,
    propagate_natural_height: true,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
  });
  scroller.set_child(list);
  const content = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0 });
  content.append(status);
  content.append(scroller);
  popover.set_child(content);
  popover.set_parent(row);
  return { list, popover, status };
}

export function setSuggestionStatus(fields: readonly SuggestionField[], message: string): void {
  for (const field of fields) {
    field.status.label = message;
  }
}

export function catalogRequestAvailable(
  fields: readonly SuggestionField[],
  disposed: boolean,
  available: boolean,
  translate: Translate,
): boolean {
  if (!disposed && !available) {
    setSuggestionStatus(fields, translate("Suggestions unavailable; enter a value manually."));
  }
  return !disposed && available;
}

export function catalogStatus(
  fields: readonly SuggestionField[],
  catalog: ProviderSuggestions,
  stale: boolean,
  base: string,
  translate: Translate,
): void {
  for (const field of fields) {
    const message =
      catalog.kind === "base-quotes" || catalog.kind === "base-targets"
        ? baseQuoteStatus(
            catalog.base === base.trim().toUpperCase(),
            stale,
            catalog.kind,
            translate,
          )
        : pairCatalogStatus(catalog.currentTradingStatus, catalog.exhaustive, stale, translate);
    field.status.label = message;
  }
}

export function noMatchStatus(fields: readonly SuggestionField[], translate: Translate): void {
  for (const field of fields) {
    if (field.list.get_first_child() === null) {
      field.status.label =
        `${field.status.label} ${translate("No matching suggestions. Enter a value manually.")}`.trim();
    }
  }
}

export function showCatalogStatus(
  fields: readonly SuggestionField[],
  catalog: ProviderSuggestions,
  stale: boolean,
  base: string,
  translate: Translate,
): void {
  catalogStatus(fields, catalog, stale, base, translate);
  noMatchStatus(fields, translate);
}

export function createSuggestionsButton(label: string, clicked: () => void): Gtk.Button {
  const button = new Gtk.Button({
    icon_name: "pan-down-symbolic",
    tooltip_text: label,
    valign: Gtk.Align.CENTER,
  });
  button.connect("clicked", () => {
    clicked();
  });
  return button;
}

export function handleTextChange(
  debounced: boolean,
  invalidateBaseCatalog: () => void,
  refresh: () => void,
  focused: boolean,
  hasSuggestions: () => boolean,
  request: () => void,
  show: () => void,
): void {
  if (debounced) {
    invalidateBaseCatalog();
  }
  refresh();
  if (focused && hasSuggestions()) {
    show();
  } else if (focused && !debounced) {
    request();
  }
}

export function clearPendingDebounce(debounce: number): void {
  if (debounce !== 0) {
    GLib.Source.remove(debounce);
  }
}

export function clearSuggestionList(list: Gtk.ListBox): void {
  let child = list.get_first_child();
  while (child !== null) {
    const next = child.get_next_sibling();
    list.remove(child);
    child = next;
  }
}

export function refreshSuggestions(
  fields: readonly SuggestionField[],
  catalog: ProviderSuggestions | undefined,
  options: Pick<IndicatorOptions, "base">,
): void {
  for (const state of fields) {
    clearSuggestionList(state.list);
    if (catalog === undefined) {
      continue;
    }
    const values = catalogCandidates(catalog, state.field, state.row.text, options.base);
    for (const value of values.slice(0, MAX_SUGGESTIONS)) {
      const item = new Gtk.Button({ halign: Gtk.Align.FILL, has_frame: false, label: value });
      item.connect("clicked", () => {
        state.row.text = value;
        state.popover.popdown();
      });
      state.list.append(item);
    }
    if (values.length === 0) {
      state.popover.popdown();
    }
  }
}

export function renderCatalogResult(
  fields: readonly SuggestionField[],
  catalog: ProviderSuggestions,
  stale: boolean,
  options: Pick<IndicatorOptions, "base">,
  translate: Translate,
): void {
  refreshSuggestions(fields, catalog, options);
  showCatalogStatus(fields, catalog, stale, options.base, translate);
  for (const field of fields) {
    field.row.set_tooltip_text(
      stale ? translate("Offline suggestions from the last validated catalog.") : "",
    );
    if (field.focused && !field.dismissed) {
      field.popover.popup();
    }
  }
}

export function detachSuggestionFields(
  fields: readonly {
    readonly list: Gtk.ListBox;
    readonly status: Gtk.Label;
    readonly popover: Gtk.Popover;
    readonly row: Adw.EntryRow;
  }[],
  clearTooltip: boolean,
): void {
  for (const field of fields) {
    if (clearTooltip) {
      field.row.set_tooltip_text("");
    }
    clearSuggestionList(field.list);
    field.status.label = "";
    field.popover.popdown();
    if (!clearTooltip) {
      field.popover.unparent();
    }
  }
}

export function clearSuggestionPopovers(
  fields: readonly {
    readonly list: Gtk.ListBox;
    readonly status: Gtk.Label;
    readonly popover: Gtk.Popover;
  }[],
): void {
  for (const field of fields) {
    clearSuggestionList(field.list);
    field.status.label = "";
    field.popover.popdown();
  }
}
