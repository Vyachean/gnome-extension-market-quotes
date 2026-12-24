import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import type Adw from "gi://Adw";
import Pango from "gi://Pango";
import type { IndicatorOptions } from "../settings.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { catalogCandidates } from "./catalog-candidates.js";
import type { SuggestionField } from "./inline-market-completion-ui.js";

const MAX_SUGGESTIONS = 30;
const POPOVER_DECORATION_ALLOWANCE = 8;
const CONTENT_DECORATION_ALLOWANCE = 16;
const NO_SIZE_REQUEST = -1;

export function clearPendingDebounce(debounce: number): void {
  if (debounce !== 0) {
    GLib.Source.remove(debounce);
  }
}

export function constrainSuggestionPopover(popover: Gtk.Popover, row: Adw.EntryRow): void {
  const content = popover.get_child();
  if (!(content instanceof Gtk.Box)) {
    return;
  }
  const scroller = content.get_last_child();
  if (!(scroller instanceof Gtk.ScrolledWindow)) {
    return;
  }
  const widgetWidth = Math.max(1, row.get_width() - POPOVER_DECORATION_ALLOWANCE);
  const innerWidth = Math.max(1, widgetWidth - CONTENT_DECORATION_ALLOWANCE);
  popover.set_size_request(widgetWidth, NO_SIZE_REQUEST);
  content.set_size_request(innerWidth, NO_SIZE_REQUEST);
  scroller.set_size_request(innerWidth, NO_SIZE_REQUEST);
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
    let child = state.list.get_first_child();
    while (child !== null) {
      const next = child.get_next_sibling();
      state.list.remove(child);
      child = next;
    }
    if (catalog === undefined) {
      continue;
    }
    const values = catalogCandidates(catalog, state.field, state.row.text, options.base);
    for (const value of values.slice(0, MAX_SUGGESTIONS)) {
      const label = new Gtk.Label({
        ellipsize: Pango.EllipsizeMode.END,
        halign: Gtk.Align.START,
        label: value,
        max_width_chars: 18,
        tooltip_text: value,
        xalign: 0,
      });
      const item = new Gtk.Button({
        child: label,
        focusable: false,
        halign: Gtk.Align.FILL,
        has_frame: false,
        tooltip_text: value,
      });
      item.connect("clicked", () => {
        state.row.text = value;
        state.popover.popdown();
      });
      state.list.append(item);
    }
    if (state.list.get_first_child() === null && state.popover.get_visible()) {
      state.popover.popdown();
      state.dismissed = false;
    }
  }
}
