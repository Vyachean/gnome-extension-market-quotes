import GLib from "gi://GLib";
import type Meta from "gi://Meta";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import {
  checkpoint,
  closePopup,
  findWindowActor,
  sleep,
  waitUntil,
  windowActors,
  windowTitles,
} from "./capture-boundary.js";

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

export function settlePreferencesWindow(window: Meta.Window): Promise<Meta.Window> {
  async function settleAttempt(
    previous: string,
    stableFrames: number,
    attempt: number,
  ): Promise<Meta.Window> {
    await sleep(100);
    for (const source of Main.messageTray.getSources()) {
      for (let index = source.notifications.length - 1; index >= 0; index -= 1) {
        source.notifications[index]?.destroy();
      }
    }
    Main.overview.hide();
    const actor = findWindowActor(windowActors(), window);
    const rect = window.get_frame_rect();
    const frame = `${rect.x},${rect.y},${rect.width},${rect.height}`;
    const settled =
      Boolean(actor?.mapped) &&
      Boolean(actor?.visible) &&
      rect.width > 0 &&
      rect.height > 0 &&
      !Main.overview.visible &&
      !Main.messageTray.visible;
    const nextStableFrames = settled && frame === previous ? stableFrames + 1 : 0;
    const titles = windowTitles(windowActors());
    console.info(
      `Preferences settle ${attempt}/150 titles=${JSON.stringify(titles)} mapped=${actor?.mapped ?? false} visible=${actor?.visible ?? false} frame=${frame} stable=${nextStableFrames}`,
    );
    if (nextStableFrames >= 3) {
      return window;
    }
    if (attempt === 150) {
      throw new Error(
        "Preferences window did not remain mapped with a stable frame for three frames",
      );
    }
    return settleAttempt(frame, nextStableFrames, attempt + 1);
  }
  return settleAttempt("", 0, 1);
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
