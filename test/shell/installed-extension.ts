import Gio from "gi://Gio";
import GObject from "gi://GObject";
import * as Main from "resource:///org/gnome/shell/ui/main.js";

const UUID = "market-quotes@vyachean.github.io";

/** Directory of the installed (packed) extension, whose modules are the ones the Shell runs. */
export function installedExtensionPath(): string {
  const extension: unknown = Main.extensionManager.lookup(UUID);
  if (
    typeof extension !== "object" ||
    extension === null ||
    !("path" in extension) ||
    typeof extension.path !== "string"
  ) {
    throw new Error("Installed extension path unavailable");
  }
  return extension.path;
}

/**
 * Test-only: when the container's monitor reports offline, emit its own network-changed signal so
 * ConnectivityLifecycle takes the production path. No indicator or poll state is touched directly.
 */
export function ensureOnline(): void {
  const monitor = Gio.NetworkMonitor.get_default();
  if (!monitor.network_available) {
    GObject.signal_emit_by_name(monitor, "network-changed", true);
  }
}
