import Gtk from "gi://Gtk";
import Pango from "gi://Pango";
import type { IndicatorOptions } from "../settings.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { catalogCandidates } from "./catalog-candidates.js";
import type { SuggestionField } from "./inline-market-completion-ui.js";

const MAX_SUGGESTIONS = 30;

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
        max_width_chars: 32,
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
