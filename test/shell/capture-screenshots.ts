import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Meta from "gi://Meta";
import type Clutter from "gi://Clutter";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import {
  captureActorGroup,
  captureRegion,
  checkpoint,
  closePopup,
  containsLabel,
  countEntries,
  sleep,
  waitUntil,
} from "./capture-boundary.js";
import { contextualCrop } from "./contextual-crop.js";

const UUID = "market-quotes@vyachean.github.io";
const DEMO_INDICATORS = [
  JSON.stringify({ api: "coinbase", base: "USD", format: "{b}/{q} {v}", quote: "GEL" }),
  JSON.stringify({ api: "coinbase", base: "BTC", format: "{b}/{q} {v}", quote: "USD" }),
];

function settingsForDemo(): void {
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
  settings.set_boolean("first-run", false);
  settings.set_strv("indicators", DEMO_INDICATORS);
  Gio.Settings.sync();
  const actual = settings.get_strv("indicators");
  assert(
    actual.length === DEMO_INDICATORS.length &&
      actual.every((value, index) => value === DEMO_INDICATORS[index]),
    "Shell settings differ from serialized demo fixture",
  );
}

function fixture(base: string, quote: string, value: number, date: Date): void {
  const found: unknown = Main.extensionManager.lookup(UUID);
  assert(typeof found === "object" && found !== null, "Extension unavailable");
  const extension: unknown = "stateObj" in found ? found.stateObj : found;
  assert(
    typeof extension === "object" && extension !== null && "indicatorCollection" in extension,
    "Indicator collection unavailable",
  );
  const collection: unknown = extension.indicatorCollection;
  assert(
    typeof collection === "object" && collection !== null && "indicators" in collection,
    "Indicator subscribers unavailable",
  );
  const indicators: unknown = collection.indicators;
  assert(Array.isArray(indicators), "Indicator subscribers unavailable");
  const candidate: unknown = indicators.find((entry: unknown) => {
    if (typeof entry !== "object" || entry === null || !("options" in entry)) {
      return false;
    }
    const options: unknown = entry.options;
    return (
      typeof options === "object" &&
      options !== null &&
      "base" in options &&
      options.base === base &&
      "quote" in options &&
      options.quote === quote
    );
  });
  assert(
    typeof candidate === "object" && candidate !== null && "onUpdatePriceData" in candidate,
    `Quote subscriber unavailable for ${base}/${quote}`,
  );
  const update = candidate.onUpdatePriceData;
  assert(typeof update === "function", "Quote subscriber unavailable");
  update.call(candidate, [{ date, value }]);
}
interface IndicatorMenu {
  open: () => void;
  close: (params?: { animate: boolean }) => void;
  isOpen: boolean;
  actor: St.Widget;
}

function isIndicatorMenu(value: unknown): value is IndicatorMenu {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "open" in value &&
    typeof value.open === "function" &&
    "close" in value &&
    typeof value.close === "function" &&
    "isOpen" in value &&
    typeof value.isOpen === "boolean" &&
    "actor" in value &&
    value.actor instanceof St.Widget
  );
}
function capturePanelClock(): void {
  const clockValue: unknown = Main.panel.statusArea.dateMenu;
  assert(
    typeof clockValue === "object" && clockValue !== null && "_clockDisplay" in clockValue,
    "Panel clock unavailable",
  );
  const clockDisplay = Reflect.get(clockValue, "_clockDisplay");
  assert(clockDisplay instanceof St.Label, "Panel clock label unavailable");
  clockDisplay.set_text("12:00");
  assert(clockDisplay.text === "12:00", "Panel clock did not accept fixed capture time");
}

async function capturePanel(button: Clutter.Actor, crypto: Clutter.Actor): Promise<void> {
  capturePanelClock();
  await captureActorGroup("panel.png", [button, crypto], 64, 44);
}

function clearNotifications(): void {
  for (const source of Main.messageTray.getSources()) {
    for (let index = source.notifications.length - 1; index >= 0; index -= 1) {
      source.notifications[index]?.destroy();
    }
  }
}

function dismissOverlays(): void {
  Main.overview.hide();
  clearNotifications();
}

async function capturePopup(menu: IndicatorMenu): Promise<void> {
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "quote popup mapping");
  await sleep(500);
  assert(countEntries(menu.actor) === 2, "Quote popup is missing its two calculator fields");
  const [x, y] = menu.actor.get_transformed_position();
  const [width, height] = menu.actor.get_transformed_size();
  const bounds = { height, width, x, y };
  const { crop, visibleTarget } = contextualCrop(bounds, 80, 50);
  console.info(
    `popup settled geometry ${JSON.stringify({
      crop,
      mapped: menu.actor.mapped,
      opacity: menu.actor.opacity,
      popup: bounds,
      visible: menu.actor.visible,
    })}`,
  );
  assert(
    menu.actor.visible && menu.actor.mapped && menu.actor.opacity > 0,
    "Quote popup is not visibly mapped",
  );
  assert(width > 0 && height > 0, "Quote popup has empty transformed bounds");
  capturePanelClock();
  await captureRegion(
    "popup.png",
    crop.left,
    crop.top,
    crop.right - crop.left,
    crop.bottom - crop.top,
    visibleTarget,
    [visibleTarget],
  );
  checkpoint("Quote popup close requested without animation");
  await closePopup(menu);
  checkpoint("Quote popup hidden and layout settled");
}

function preparePreferencesEnvironment(): void {
  const extension = Main.extensionManager.lookup(UUID);
  assert(extension.hasPrefs, "Extension preferences unavailable");
  const schemaDir = extension.dir.get_child("schemas").get_path();
  assert(schemaDir !== null, "Installed extension schema directory unavailable");
  assert(GLib.setenv("GSETTINGS_SCHEMA_DIR", schemaDir, true), "Could not set schema directory");
  assert(GLib.setenv("GDK_BACKEND", "wayland", true), "Could not set preferences backend");
  assert(
    GLib.setenv("WAYLAND_DISPLAY", "gnome-shell-test-display", true),
    "Could not set preferences display",
  );
  // The test tool gives Shell a private XDG directory and keyfile settings backend.
  // D-Bus activated services otherwise inherit the outer session's environment.
  const variables = [
    "GSETTINGS_SCHEMA_DIR",
    "GSETTINGS_BACKEND",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
    "GDK_BACKEND",
    "WAYLAND_DISPLAY",
  ];
  const [started, stdout, stderr, status] = GLib.spawn_sync(
    null,
    ["dbus-update-activation-environment", ...variables],
    null,
    GLib.SpawnFlags.SEARCH_PATH,
    null,
  );
  console.info(
    `Activation environment stdout: ${new TextDecoder().decode(stdout ?? new Uint8Array())}`,
  );
  console.info(
    `Activation environment stderr: ${new TextDecoder().decode(stderr ?? new Uint8Array())}`,
  );
  assert(started, "Could not start dbus-update-activation-environment");
  assert(GLib.spawn_check_wait_status(status), "Could not update D-Bus activation environment");
}

function windows(): Meta.WindowActor[] {
  const shell: unknown = Reflect.get(globalThis, "global");
  assert(
    typeof shell === "object" && shell !== null && "get_window_actors" in shell,
    "Window list unavailable",
  );
  const getActors: unknown = shell.get_window_actors;
  assert(typeof getActors === "function", "Window list unavailable");
  const actors: unknown = getActors.call(shell);
  assert(Array.isArray(actors), "Window list unavailable");
  return actors.filter(
    (actor: unknown): actor is Meta.WindowActor => actor instanceof Meta.WindowActor,
  );
}

function preferences(): Meta.WindowActor | undefined {
  return windows().find(
    (actor) => actor.get_meta_window()?.get_title() === "Market Quotes" && actor.mapped,
  );
}

async function capturePreferences(): Promise<void> {
  preparePreferencesEnvironment();
  assert(Main.extensionManager.openExtensionPrefs(UUID, "", {}), "Could not open preferences");
  try {
    await waitUntil(() => preferences() !== undefined, "preferences window mapping");
  } catch (error) {
    checkpoint(
      `Preferences window timeout; windows: ${JSON.stringify(
        windows().map((actor) => ({
          mapped: actor.mapped,
          title: actor.get_meta_window()?.get_title(),
          wm_class: actor.get_meta_window()?.get_wm_class(),
        })),
      )}`,
    );
    throw error;
  }
  await sleep(1000);
  const actor = preferences();
  assert(actor !== undefined, "Preferences window disappeared");
  const window = actor.get_meta_window();
  assert(window !== null, "Preferences window unavailable");
  const { x, y, width, height } = window.get_frame_rect();
  const { crop, visibleTarget } = contextualCrop({ height, width, x, y }, 40, 30);
  await captureRegion(
    "preferences.png",
    crop.left,
    crop.top,
    crop.right - crop.left,
    crop.bottom - crop.top,
    visibleTarget,
    [visibleTarget],
  );
}

export async function run(): Promise<void> {
  checkpoint("Starting Market Quotes screenshot capture");
  settingsForDemo();
  dismissOverlays();
  await waitUntil(
    () =>
      Main.panel.statusArea["market-quotes-indicator-0"] !== undefined &&
      Main.panel.statusArea["market-quotes-indicator-1"] !== undefined,
    "quote indicators",
  );
  const button: unknown = Main.panel.statusArea["market-quotes-indicator-0"];
  const crypto: unknown = Main.panel.statusArea["market-quotes-indicator-1"];
  assert(button instanceof St.Widget, "Fiat indicator missing");
  assert(crypto instanceof St.Widget, "Crypto indicator missing");
  fixture("USD", "GEL", 2.71, new Date("2026-12-18T12:00:00Z"));
  fixture("BTC", "USD", 67_432.18, new Date("2026-12-18T12:00:00Z"));
  await sleep(500);
  assert(containsLabel(button, "USD/GEL 2.71"), "Fiat fixture value is not visible in the panel");
  assert(
    containsLabel(crypto, "BTC/USD 67,432.18"),
    "Crypto fixture value is not visible in the panel",
  );
  await capturePanel(button, crypto);

  const target: unknown = button;
  assert(
    typeof target === "object" && target !== null && "menu" in target,
    "Indicator menu missing",
  );
  const menuValue: unknown = target.menu;
  assert(isIndicatorMenu(menuValue), "Unexpected menu");
  await capturePopup(menuValue);
  await capturePreferences();
  checkpoint("MARKET_QUOTES_SCREENSHOTS_OK");
}

export function finish(): void {
  checkpoint("Market Quotes screenshot capture finished");
}
