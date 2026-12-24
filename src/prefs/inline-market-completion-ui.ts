import type Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Pango from "gi://Pango";
import type { IndicatorOptions } from "../settings.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import {
  clearSuggestionList,
  constrainSuggestionPopover,
  refreshSuggestions,
} from "./inline-market-completion-list.js";
import { attachFieldControls } from "./inline-market-completion-keys.js";
import {
  baseQuoteCompactStatus,
  baseQuoteStatus,
  pairCatalogCompactStatus,
  pairCatalogStatus,
} from "./base-quote-status.js";
import type { Translate } from "./indicator-editor.js";
export interface SuggestionField {
  focused: boolean;
  dismissed: boolean;
  readonly field: "base" | "quote";
  readonly list: Gtk.ListBox;
  readonly status: Gtk.Label;
  readonly popover: Gtk.Popover;
  readonly row: Adw.EntryRow;
  suggestionsButton: Gtk.Button;
  readonly suggestionsActionLabel: string;
}
const SUGGESTIONS_HEIGHT = 240;
export function createFieldPopover(row: Adw.EntryRow): {
  list: Gtk.ListBox;
  popover: Gtk.Popover;
  status: Gtk.Label;
} {
  // A completion popup must remain outside the focus chain. Autohide grabs focus.
  const popover = new Gtk.Popover({ autohide: false, focusable: false, has_arrow: false });
  const list = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.SINGLE });
  const status = new Gtk.Label({
    ellipsize: Pango.EllipsizeMode.END,
    halign: Gtk.Align.START,
    margin_bottom: 6,
    margin_end: 8,
    margin_start: 8,
    margin_top: 6,
    max_width_chars: 36,
    single_line_mode: true,
    wrap: false,
  });
  status.set_name("market-suggestions-status");
  const scroller = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    max_content_height: SUGGESTIONS_HEIGHT,
    min_content_height: 0,
    propagate_natural_height: true,
    propagate_natural_width: false,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
  });
  scroller.set_child(list);
  const content = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0 });
  content.append(status);
  content.append(scroller);
  popover.set_child(content);
  popover.set_parent(row);
  const constrain = (): void => {
    constrainSuggestionPopover(popover, row);
  };
  row.connect("notify::width", constrain);
  row.connect("map", constrain);
  popover.connect("notify::visible", constrain);
  return { list, popover, status };
}
export function setSuggestionStatus(
  fields: readonly SuggestionField[],
  message: string,
  compact: string,
): void {
  for (const field of fields) {
    field.status.label = compact;
    field.status.set_tooltip_text(message);
    field.suggestionsButton.set_tooltip_text(`${field.suggestionsActionLabel}: ${message}`);
  }
}
export function setLoadingStatus(fields: readonly SuggestionField[], translate: Translate): void {
  setSuggestionStatus(
    fields,
    translate("Loading market suggestions… Manual entry is always available."),
    translate("Loading…"),
  );
}
export function catalogRequestAvailable(
  fields: readonly SuggestionField[],
  disposed: boolean,
  available: boolean,
  translate: Translate,
): boolean {
  if (!disposed && !available) {
    setSuggestionStatus(
      fields,
      translate("Suggestions unavailable; enter a value manually."),
      translate("Unavailable"),
    );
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
    const compact =
      catalog.kind === "base-quotes" || catalog.kind === "base-targets"
        ? baseQuoteCompactStatus(catalog.kind, stale, translate)
        : pairCatalogCompactStatus(
            catalog.currentTradingStatus,
            catalog.exhaustive,
            stale,
            translate,
          );
    setSuggestionStatus([field], message, compact);
  }
}
export function noMatchStatus(fields: readonly SuggestionField[], translate: Translate): void {
  for (const field of fields) {
    if (field.list.get_first_child() === null) {
      const emptyMessage = translate("No matching suggestions. Enter a value manually.");
      field.status.label = translate("No matches");
      const catalogDetail = field.status.tooltip_text ?? "";
      field.status.set_tooltip_text(
        catalogDetail.includes(emptyMessage)
          ? catalogDetail
          : `${catalogDetail} ${emptyMessage}`.trim(),
      );
      field.suggestionsButton.set_tooltip_text(
        `${field.suggestionsActionLabel}: ${field.status.tooltip_text}`,
      );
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
    if (
      field.focused &&
      !field.dismissed &&
      field.row.get_mapped() &&
      field.popover.get_parent() === field.row &&
      field.list.get_first_child() !== null
    ) {
      constrainSuggestionPopover(field.popover, field.row);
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
    readonly suggestionsButton: Gtk.Button;
    readonly suggestionsActionLabel: string;
  }[],
  clearTooltip: boolean,
): void {
  for (const field of fields) {
    clearSuggestionList(field.list);
    field.status.label = "";
    field.status.set_tooltip_text(null);
    field.suggestionsButton.set_tooltip_text(field.suggestionsActionLabel);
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
    readonly suggestionsButton: Gtk.Button;
    readonly suggestionsActionLabel: string;
  }[],
): void {
  for (const field of fields) {
    clearSuggestionList(field.list);
    field.status.label = "";
    field.status.set_tooltip_text(null);
    field.suggestionsButton.set_tooltip_text(field.suggestionsActionLabel);
    field.popover.popdown();
  }
}
export function showFieldSuggestions(
  fields: readonly SuggestionField[],
  field: SuggestionField,
  catalog: ProviderSuggestions | undefined,
  stale: boolean,
  options: Pick<IndicatorOptions, "base">,
  translate: Translate,
  canShow: () => boolean,
  prepare: () => void,
): void {
  prepare();
  refreshSuggestions(fields, catalog, options);
  if (catalog !== undefined) {
    showCatalogStatus(fields, catalog, stale, options.base, translate);
  }
  if (
    canShow() &&
    field.list.get_first_child() !== null &&
    field.row.get_mapped() &&
    field.popover.get_parent() === field.row
  ) {
    constrainSuggestionPopover(field.popover, field.row);
    field.popover.popup();
  }
}
export function prepareMappedField(field: SuggestionField, isDisposed: () => boolean): () => void {
  return () => {
    if (!isDisposed() && field.row.get_mapped() && field.popover.get_parent() === field.row) {
      field.focused = true;
      field.dismissed = false;
    }
  };
}
export function attachFieldInteractions(
  row: Adw.EntryRow,
  popover: Gtk.Popover,
  list: Gtk.ListBox,
  show: () => void,
  label: string,
  enter: () => void,
  leave: () => void,
  dismiss: () => void,
  activate: (index: number) => void,
  changed: () => void,
): Gtk.Button {
  const suggestionsButton = new Gtk.Button({
    icon_name: "pan-down-symbolic",
    tooltip_text: label,
    valign: Gtk.Align.CENTER,
  });
  suggestionsButton.set_name("market-suggestions-button");
  suggestionsButton.update_property([Gtk.AccessibleProperty.LABEL], [label]);
  suggestionsButton.connect("clicked", enter);
  row.add_suffix(suggestionsButton);
  suggestionsButton.set_focusable(false);
  popover.connect("closed", dismiss);
  attachFieldControls(row, popover, list, show, enter, leave, dismiss, activate, changed);
  return suggestionsButton;
}
