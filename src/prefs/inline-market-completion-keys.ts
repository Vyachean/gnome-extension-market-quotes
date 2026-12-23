import Gdk from "gi://Gdk";
import Gtk from "gi://Gtk";

export function attachSuggestionKeys(
  row: Gtk.Widget,
  popover: Gtk.Popover,
  list: Gtk.ListBox,
  show: () => void,
  dismiss: () => void,
  activate: (index: number) => void,
): void {
  let selected = -1;
  const keys = new Gtk.EventControllerKey();
  keys.connect("key-pressed", (_controller, keyval) => {
    if (keyval === Gdk.KEY_Escape) {
      dismiss();
      popover.popdown();
      return true;
    }
    if (keyval === Gdk.KEY_Down || keyval === Gdk.KEY_Up) {
      if (!popover.get_visible()) {
        show();
      }
      let count = 0;
      for (let child = list.get_first_child(); child !== null; child = child.get_next_sibling()) {
        count += 1;
      }
      if (count > 0) {
        selected = (selected + (keyval === Gdk.KEY_Down ? 1 : count - 1)) % count;
        for (let index = 0; index < count; index += 1) {
          updateHighlight(list.get_row_at_index(index)?.get_child(), index === selected);
        }
      }
      return true;
    }
    if (keyval === Gdk.KEY_Return || keyval === Gdk.KEY_KP_Enter) {
      activate(selected);
      return selected >= 0;
    }
    return false;
  });
  row.add_controller(keys);
}

function updateHighlight(child: Gtk.Widget | null | undefined, selected: boolean): void {
  if (!(child instanceof Gtk.Button)) {
    return;
  }
  if (selected) {
    child.add_css_class("suggested-action");
  } else {
    child.remove_css_class("suggested-action");
  }
}

export function attachTextChanges(row: Gtk.Widget, changed: () => void): void {
  row.connect("notify::text", changed);
}
