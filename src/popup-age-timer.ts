import GLib from "gi://GLib";
import type * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

const REFRESH_SECONDS = 30;

/** Refresh relative popup timing while its owning menu is open. */
export function connectPopupAgeTimer(menu: PopupMenu.PopupMenu, refresh: () => void): () => void {
  let source = 0;
  let disposed = false;
  const stop = (): void => {
    if (source !== 0) {
      GLib.Source.remove(source);
      source = 0;
    }
  };
  let signal = 0;
  try {
    signal = menu.connect("open-state-changed", (_menu, open: boolean) => {
      if (disposed) {
        return;
      }
      if (open) {
        refresh();
        if (source === 0) {
          source = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
            if (disposed) {
              return GLib.SOURCE_REMOVE;
            }
            refresh();
            return GLib.SOURCE_CONTINUE;
          });
        }
      } else {
        stop();
      }
    });
  } catch (error) {
    disposed = true;
    stop();
    throw error;
  }
  let actorSignal = 0;
  try {
    actorSignal = menu.actor.connect("destroy", () => {
      if (!disposed) {
        disposed = true;
        stop();
        menu.disconnect(signal);
        actorSignal = 0;
      }
    });
  } catch (error) {
    disposed = true;
    stop();
    menu.disconnect(signal);
    throw error;
  }
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    stop();
    if (signal !== 0) {
      menu.disconnect(signal);
    }
    if (actorSignal !== 0) {
      menu.actor.disconnect(actorSignal);
    }
  };
}
