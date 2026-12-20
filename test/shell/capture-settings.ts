import GLib from "gi://GLib";
import type Meta from "gi://Meta";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import { checkpoint, closePopup, sleep, waitUntil } from "./capture-boundary.js";

const EXPECTED_INDICATORS = [
  { api: "coinbase", base: "USD", format: "{b}/{q} {v}", quote: "GEL" },
  { api: "coinbase", base: "BTC", format: "{b}/{q} {v}", quote: "USD" },
];

export function preferencesWindowDiagnostics(actors: Meta.WindowActor[]): string {
  return JSON.stringify(
    actors.map((actor) => {
      const window = actor.meta_window;
      if (window === null) {
        return { mapped: actor.mapped, title: null, visible: actor.visible };
      }
      const frame = window.get_frame_rect();
      return {
        frame: `${frame.x},${frame.y},${frame.width},${frame.height}`,
        mapped: actor.mapped,
        title: window.get_title(),
        visible: actor.visible,
        wmClass: window.get_wm_class(),
      };
    }),
  );
}

export function captureSessionEnvironment(): string {
  return JSON.stringify(
    Object.fromEntries(
      [
        "DISPLAY",
        "GDK_BACKEND",
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
        "XDG_SESSION_TYPE",
      ].map((key) => [key, GLib.getenv(key)]),
    ),
  );
}

export function assertDemoIndicatorValues(rawValues: readonly string[], source: string): void {
  assert(rawValues.length === EXPECTED_INDICATORS.length, `${source}: expected two indicator rows`);
  for (const [index, raw] of rawValues.entries()) {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error(`${source}: indicator row ${index + 1} is not valid JSON`);
    }
    assert(
      typeof value === "object" && value !== null && !Array.isArray(value),
      `${source}: indicator row ${index + 1} must be a JSON object`,
    );
    assert(
      Reflect.get(value, "api") === "coinbase" &&
        typeof Reflect.get(value, "base") === "string" &&
        typeof Reflect.get(value, "quote") === "string" &&
        Reflect.get(value, "format") === "{b}/{q} {v}",
      `${source}: indicator row ${index + 1} does not match the production settings schema`,
    );
  }
  assert(
    rawValues[0] === JSON.stringify(EXPECTED_INDICATORS[0]) &&
      rawValues[1] === JSON.stringify(EXPECTED_INDICATORS[1]),
    `${source}: stored values differ from the serialized demo fixture`,
  );
}

export function assertSharedDemoSettings(): void {
  const [success, stdout, stderr] = GLib.spawn_sync(
    null,
    [
      "gjs",
      "-c",
      "import Gio from 'gi://Gio'; const settings = new Gio.Settings({ schema_id: 'org.gnome.shell.extensions.market-quotes' }); print(JSON.stringify(settings.get_strv('indicators')));",
    ],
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
  const settingsOutput = new TextDecoder().decode(stdout).trim();
  let stored: unknown;
  try {
    stored = JSON.parse(settingsOutput);
  } catch {
    throw new Error("Separate preferences process returned invalid settings JSON");
  }
  assert(Array.isArray(stored), "Separate preferences process returned non-array indicators");
  assert(stored.length === 2, "Separate preferences process did not read exactly two indicators");
  assert(
    stored.every((raw): raw is string => typeof raw === "string"),
    "Stored rows must be strings",
  );
  assertDemoIndicatorValues(stored, "Separate preferences process");
  checkpoint("Separate preferences process parsed both exact configured indicator rows");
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
