import type Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";

const SUGGESTIONS_HEIGHT = 240;

export function createFieldPopover(row: Adw.EntryRow): { list: Gtk.ListBox; popover: Gtk.Popover } {
  const popover = new Gtk.Popover({ autohide: true, has_arrow: false });
  const list = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.NONE });
  const scroller = new Gtk.ScrolledWindow({
    max_content_height: SUGGESTIONS_HEIGHT,
    min_content_height: 0,
    propagate_natural_height: true,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
  });
  scroller.set_child(list);
  popover.set_child(scroller);
  popover.set_parent(row);
  return { list, popover };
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
  hasSuggestions: boolean,
  request: () => void,
  show: () => void,
): void {
  if (debounced) {
    invalidateBaseCatalog();
  }
  refresh();
  if (focused && hasSuggestions) {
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

export function detachSuggestionFields(
  fields: readonly {
    readonly list: Gtk.ListBox;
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
    field.popover.popdown();
    if (!clearTooltip) {
      field.popover.unparent();
    }
  }
}

export function clearSuggestionPopovers(
  fields: readonly {
    readonly list: Gtk.ListBox;
    readonly popover: Gtk.Popover;
  }[],
): void {
  for (const field of fields) {
    clearSuggestionList(field.list);
    field.popover.popdown();
  }
}
