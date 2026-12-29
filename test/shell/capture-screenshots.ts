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
  assertPopupTiming,
  actorBounds,
  isCaptureMenu,
  unionBounds,
  type CaptureMenu,
  countEntries,
  sleep,
  waitUntil,
} from "./capture-boundary.js";
import { contextualCrop } from "./contextual-crop.js";
import { installVirtualWallClock } from "./virtual-wall-clock.js";
import { captureStateCases } from "./capture-state-cases.js";
import { liveIndicator } from "./indicator-access.js";
import {
  installFixtureTransport,
  loadInstalledHttpSeam,
  loadInstalledPopupRenderer,
} from "./fixture-transport.js";
import { ensureOnline, installedExtensionPath } from "./installed-extension.js";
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
function fixture(index: number, value: number, date: Date): void {
  liveIndicator(index).onUpdatePriceData([{ date, value }]);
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
export async function capturePopup(
  menu: CaptureMenu,
  name = "popup.png",
  requireTiming = true,
  additionalActors: Clutter.Actor[] = [],
): Promise<void> {
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "quote popup mapping");
  await sleep(500);
  if (requireTiming) {
    assertPopupTiming(menu.actor);
  }
  assert(countEntries(menu.actor) === 2, "Quote popup is missing its two calculator fields");
  const bounds = unionBounds([
    actorBounds(menu.actor),
    ...additionalActors.map((actor) => actorBounds(actor)),
  ]);
  const { height, width } = bounds;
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
  assert(
    additionalActors.every((actor) => actor.visible && actor.mapped),
    "An additional popup capture actor is not visible",
  );
  capturePanelClock();
  await captureRegion(
    name,
    crop.left,
    crop.top,
    crop.right - crop.left,
    crop.bottom - crop.top,
    visibleTarget,
    [visibleTarget],
  );
  checkpoint("Quote popup close requested without animation");
  await closePopup({
    actor: menu.actor,
    close: () => {
      menu.close();
    },
    get isOpen() {
      return menu.isOpen;
    },
  });
  checkpoint("Quote popup hidden and layout settled");
}
async function preparePreferencesEnvironment(): Promise<void> {
  const extension = Main.extensionManager.lookup(UUID);
  assert(extension.hasPrefs, "Extension preferences unavailable");
  const schemaDir = extension.dir.get_child("schemas").get_path();
  assert(schemaDir !== null, "Installed extension schema directory unavailable");
  const environment: Record<string, string> = {
    GDK_BACKEND: "wayland",
    GSETTINGS_SCHEMA_DIR: schemaDir,
    WAYLAND_DISPLAY: GLib.getenv("WAYLAND_DISPLAY") ?? "gnome-shell-test-display",
  };
  for (const name of [
    "GSETTINGS_BACKEND",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
    "XDG_RUNTIME_DIR",
  ]) {
    const value = GLib.getenv(name);
    assert(value !== null && value !== "", `Missing Shell environment variable ${name}`);
    environment[name] = value;
  }
  const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
  const dbus = "org.freedesktop.DBus";
  const path = "/org/freedesktop/DBus";
  const flags = Gio.DBusCallFlags.NONE;
  const callBus = (method: string, params: GLib.Variant): GLib.Variant =>
    bus.call_sync(dbus, path, dbus, method, params, null, flags, 5000, null);
  const reply = callBus("UpdateActivationEnvironment", new GLib.Variant("(a{ss})", [environment]));
  assert(reply.get_type_string() === "()", "Unexpected activation environment update reply");
  const service = "org.gnome.Shell.Extensions";
  const hasOwner = (): boolean => {
    const result = callBus("NameHasOwner", new GLib.Variant("(s)", [service]));
    assert(result.get_type_string() === "(b)", "Unexpected service owner reply");
    const value: unknown = result.deep_unpack();
    assert(Array.isArray(value) && typeof value[0] === "boolean", "Invalid service owner reply");
    return value[0];
  };
  if (!hasOwner()) {
    return;
  }
  const pidReply = callBus("GetConnectionUnixProcessID", new GLib.Variant("(s)", [service]));
  assert(pidReply.get_type_string() === "(u)", "Unexpected service process reply");
  const value: unknown = pidReply.deep_unpack();
  assert(Array.isArray(value) && typeof value[0] === "number", "Invalid service process reply");
  const args = ["kill", "-TERM", String(value[0])];
  const search = GLib.SpawnFlags.SEARCH_PATH;
  const [started, , stderr, status] = GLib.spawn_sync(null, args, null, search, null);
  console.info(`Preferences service stop stderr: ${new TextDecoder().decode(stderr ?? undefined)}`);
  assert(started, "Could not start preferences service stop command");
  assert(GLib.spawn_check_wait_status(status), "Could not stop preferences service");
  await waitUntil(() => !hasOwner(), "preferences service shutdown");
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
  await preparePreferencesEnvironment();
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
export async function capturePanel(name: string, actors: Clutter.Actor[]): Promise<void> {
  await captureActorGroup(name, actors, 64, 44);
}
export async function run(): Promise<void> {
  const restoreClock = installVirtualWallClock(() => Date.UTC(2026, 11, 18, 12, 20, 0));
  try {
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
    fixture(0, 2.71, new Date("2026-12-18T12:01:00Z"));
    fixture(1, 67_432.18, new Date("2026-12-18T12:00:00Z"));
    await sleep(500);
    assert(containsLabel(button, "USD/GEL 2.71"), "Fiat fixture value is not visible in the panel");
    assert(
      containsLabel(crypto, "BTC/USD 67,432.18"),
      "Crypto fixture value is not visible in the panel",
    );
    capturePanelClock();
    await capturePanel("panel.png", [button, crypto]);
    const menuCandidate: unknown = Reflect.get(button, "menu");
    assert(isCaptureMenu(menuCandidate), "Indicator menu missing");
    const menuValue = menuCandidate;
    await capturePopup(menuValue);
    const transport = installFixtureTransport(
      await loadInstalledHttpSeam(installedExtensionPath()),
    );
    try {
      const renderer = await loadInstalledPopupRenderer(installedExtensionPath());
      ensureOnline();
      await waitUntil(() => transport.requests.length > 0, "online fixture quote request");
      await waitUntil(() => containsLabel(button, "USD/GEL 2.72"), "fixture quote history update");
      await captureStateCases(
        button,
        crypto,
        menuValue,
        new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" }),
        renderer,
      );
    } finally {
      transport.uninstall();
    }
    await capturePreferences();
    checkpoint("MARKET_QUOTES_SCREENSHOTS_OK");
  } finally {
    restoreClock();
  }
}
