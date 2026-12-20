import GLib from "gi://GLib";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import { checkpoint, closePopup, sleep, waitUntil } from "./capture-boundary.js";

export function assertSharedDemoSettings(): void {
  const [success, stdout, stderr] = GLib.spawn_sync(
    null,
    ["gsettings", "get", "org.gnome.shell.extensions.market-quotes", "indicators"],
    null,
    GLib.SpawnFlags.SEARCH_PATH,
    null,
  );
  assert(
    success,
    `Could not read demo indicators through the shared settings backend: ${
      stderr === null ? "no diagnostic" : new TextDecoder().decode(stderr)
    }`,
  );
  assert(stdout !== null, "Preferences process returned no settings output");
  const settingsOutput = new TextDecoder().decode(stdout);
  assert(
    settingsOutput.includes("USD") && settingsOutput.includes("GEL"),
    "Shared settings are missing USD/GEL",
  );
  assert(
    settingsOutput.includes("BTC") && settingsOutput.includes("USD"),
    "Shared settings are missing BTC/USD",
  );
  checkpoint("Separate preferences process can read both configured indicators");
}

interface PopupMenu {
  close: (params?: { animate: boolean }) => void;
  isOpen: boolean;
  actor: { visible: boolean };
}

function isPopupMenu(value: unknown): value is PopupMenu {
  return (
    typeof value === "object" &&
    value !== null &&
    "close" in value &&
    typeof value.close === "function" &&
    "isOpen" in value &&
    typeof value.isOpen === "boolean" &&
    "actor" in value &&
    typeof value.actor === "object" &&
    value.actor !== null &&
    "visible" in value.actor &&
    typeof value.actor.visible === "boolean"
  );
}

export async function replaceDemoIndicators(settingsForDemo: () => void): Promise<void> {
  const openMenus: PopupMenu[] = [];
  for (const value of Object.values(Main.panel.statusArea)) {
    if (typeof value !== "object" || value === null || !("menu" in value)) {
      continue;
    }
    const menu: unknown = value.menu;
    if (isPopupMenu(menu) && menu.isOpen) {
      openMenus.push(menu);
    }
  }
  if (openMenus.length > 0) {
    checkpoint(`Closing ${openMenus.length} initially open indicator popup(s) without animation`);
    await Promise.all(openMenus.map((menu) => closePopup(menu)));
  }

  checkpoint("Demo indicator settings replacement starting");
  settingsForDemo();
  checkpoint("Demo indicator settings replacement completed");
  await waitUntil(() => {
    const first: unknown = Main.panel.statusArea["market-quotes-indicator-0"];
    const second: unknown = Main.panel.statusArea["market-quotes-indicator-1"];
    return (
      first instanceof St.Widget &&
      second instanceof St.Widget &&
      first.mapped &&
      second.mapped &&
      first.visible &&
      second.visible
    );
  }, "replacement indicators to map");
  const first = Main.panel.statusArea["market-quotes-indicator-0"];
  const second = Main.panel.statusArea["market-quotes-indicator-1"];
  await sleep(100);
  assert(
    Main.panel.statusArea["market-quotes-indicator-0"] === first &&
      Main.panel.statusArea["market-quotes-indicator-1"] === second,
    "Replacement indicators changed before layout settled",
  );
  checkpoint("Replacement indicators mapped and layout settled");
}
