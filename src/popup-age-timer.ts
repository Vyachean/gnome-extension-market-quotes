import GLib from "gi://GLib";
import type * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

const REFRESH_SECONDS = 30;

/** Refresh relative popup timing while its owning menu is open. */
export function connectPopupAgeTimer(menu: PopupMenu.PopupMenu, refresh: () => void): () => void {
  let source = 0;
  menu.connect("open-state-changed", (_menu, open: boolean) => {
    if (open) {
      refresh();
      if (source === 0) {
        source = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
          refresh();
          return GLib.SOURCE_CONTINUE;
        });
      }
    } else if (source !== 0) {
      GLib.Source.remove(source);
      source = 0;
    }
  });
  return () => {
    if (source !== 0) {
      GLib.Source.remove(source);
    }
    source = 0;
  };
}
