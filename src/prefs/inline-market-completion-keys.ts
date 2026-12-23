import Gdk from "gi://Gdk";
import Gtk from "gi://Gtk";

const NO_SELECTION = -1;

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

function rowCount(list: Gtk.ListBox): number {
  let count = 0;
  for (let child = list.get_first_child(); child !== null; child = child.get_next_sibling()) {
    count += 1;
  }
  return count;
}

function highlightSelection(list: Gtk.ListBox, count: number, selected: number): void {
  for (let index = 0; index < count; index += 1) {
    const row = list.get_row_at_index(index);
    updateHighlight(row?.get_child(), index === selected);
    if (index === selected && row !== null) {
      list.select_row(row);
    }
  }
}

export function resetSuggestionSelection(list: Gtk.ListBox): void {
  for (let index = 0; index < rowCount(list); index += 1) {
    updateHighlight(list.get_row_at_index(index)?.get_child(), false);
  }
  list.unselect_all();
}

export function attachSuggestionKeys(
  row: Gtk.Widget,
  popover: Gtk.Popover,
  list: Gtk.ListBox,
  show: () => void,
  dismiss: () => void,
  activate: (index: number) => void,
): void {
  const reset = (): void => {
    resetSuggestionSelection(list);
  };
  popover.connect("closed", reset);
  const keys = new Gtk.EventControllerKey();
  keys.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);
  keys.connect("key-pressed", (_controller, keyval) => {
    const count = rowCount(list);
    const selectedRow = list.get_selected_row();
    const selected = selectedRow?.get_index() ?? NO_SELECTION;
    if (keyval === Gdk.KEY_Escape) {
      if (!popover.get_visible()) {
        return false;
      }
      dismiss();
      popover.popdown();
      return true;
    }
    if (keyval === Gdk.KEY_Down || keyval === Gdk.KEY_Up) {
      if (count === 0) {
        return false;
      }
      if (!popover.get_visible()) {
        show();
      }
      let next: number;
      if (selected < 0) {
        next = keyval === Gdk.KEY_Up ? count - 1 : 0;
      } else {
        next = (selected + (keyval === Gdk.KEY_Down ? 1 : count - 1)) % count;
      }
      highlightSelection(list, count, next);
      return true;
    }
    if (keyval === Gdk.KEY_Return || keyval === Gdk.KEY_KP_Enter) {
      if (!popover.get_visible() || selected < 0 || selected >= count) {
        return false;
      }
      activate(selected);
      return true;
    }
    return false;
  });
  row.add_controller(keys);
}

export function attachTextChanges(row: Gtk.Widget, changed: () => void): void {
  row.connect("notify::text", changed);
}

export function attachFieldFocus(row: Gtk.Widget, enter: () => void, leave: () => void): void {
  const focus = new Gtk.EventControllerFocus();
  focus.connect("enter", enter);
  focus.connect("leave", leave);
  row.add_controller(focus);
}

export function attachFieldControls(
  row: Gtk.Widget,
  popover: Gtk.Popover,
  list: Gtk.ListBox,
  show: () => void,
  enter: () => void,
  leave: () => void,
  dismiss: () => void,
  activate: (index: number) => void,
  changed: () => void,
): void {
  attachFieldFocus(row, enter, leave);
  attachSuggestionKeys(row, popover, list, show, dismiss, activate);
  attachTextChanges(row, changed);
}
