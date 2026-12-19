import Gio from "gi://Gio";
import type Clutter from "gi://Clutter";
import St from "gi://St";
import type Meta from "gi://Meta";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import {
  captureRegion,
  checkpoint,
  closePopup,
  findPreferencesWindow,
  sleep,
  stageSize,
  waitUntil,
  windowActors,
  windowTitles,
} from "./capture-boundary.js";

const UUID = "market-quotes@vyachean.github.io";
function fixture(index: number, value: number, date: Date): void {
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
  const candidate: unknown = indicators[index];
  assert(
    typeof candidate === "object" && candidate !== null && "onUpdatePriceData" in candidate,
    "Unexpected indicator implementation",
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
function containsLabel(actor: Clutter.Actor, text: string): boolean {
  if (actor instanceof St.Label && actor.text.includes(text)) {
    return true;
  }
  return actor
    .get_children()
    .some((child) => child instanceof St.Widget && containsLabel(child, text));
}

function countEntries(actor: Clutter.Actor): number {
  return (
    (actor instanceof St.Entry ? 1 : 0) +
    actor
      .get_children()
      .reduce((count, child) => count + (child instanceof St.Widget ? countEntries(child) : 0), 0)
  );
}

function settingsForDemo(): void {
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
  settings.set_boolean("first-run", false);
  settings.set_strv("indicators", [
    JSON.stringify({ api: "coinbase", base: "USD", format: "{b}/{q} {v}", quote: "GEL" }),
    JSON.stringify({ api: "coinbase", base: "BTC", format: "{b}/{q} {v}", quote: "USD" }),
  ]);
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

async function capturePanel(button: Clutter.Actor): Promise<void> {
  const [x, y] = button.get_transformed_position();
  const [width] = button.get_transformed_size();
  assert(button.visible && width > 0, "Fiat panel indicator is not mapped");
  capturePanelClock();
  await captureRegion("panel.png", x - 190, y - 58, width + 380, 140, {
    height: button.get_transformed_size()[1],
    width,
    x,
    y,
  });
}

function clearNotifications(): void {
  for (const source of Main.messageTray.getSources()) {
    for (const notification of source.notifications) {
      notification.destroy();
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
  const { height: stageHeight, width: stageWidth } = stageSize();
  const bounds = { height, width, x, y };
  console.info(
    `popup settled geometry ${JSON.stringify({
      mapped: menu.actor.mapped,
      opacity: menu.actor.opacity,
      popup: bounds,
      stage: { height: stageHeight, width: stageWidth },
      visible: menu.actor.visible,
    })}`,
  );
  assert(
    menu.actor.visible && menu.actor.mapped && menu.actor.opacity > 0,
    "Quote popup is not visibly mapped",
  );
  assert(width > 0 && height > 0, "Quote popup has empty transformed bounds");
  assert(
    Math.min(stageWidth, x + width) > Math.max(0, x) &&
      Math.min(stageHeight, y + height) > Math.max(0, y),
    "Quote popup does not intersect the stage",
  );
  capturePanelClock();
  await captureRegion("popup.png", x - 80, y - 50, width + 160, height + 100, bounds);
  checkpoint("Quote popup close requested without animation");
  await closePopup(menu);
  checkpoint("Quote popup hidden and layout settled");
}

function findWindowActor(
  actors: Meta.WindowActor[],
  window: Meta.Window | undefined,
): Meta.WindowActor | undefined {
  if (window === undefined) {
    return undefined;
  }
  for (const actor of actors) {
    if (actor.meta_window === window) {
      return actor;
    }
  }
  return undefined;
}

async function findPreferencesAttempt(attempt: number): Promise<Meta.Window | undefined> {
  const actors = windowActors();
  const window = findPreferencesWindow(actors);
  console.info(`Preferences startup ${attempt}/150 titles=${JSON.stringify(windowTitles(actors))}`);
  const actor = findWindowActor(actors, window);
  if (window !== undefined && actor !== undefined && actor.mapped && actor.visible) {
    return window;
  }
  if (attempt === 150) {
    return undefined;
  }
  await sleep(100);
  return findPreferencesAttempt(attempt + 1);
}

async function settlePreferencesAttempt(
  window: Meta.Window,
  attempt: number,
  previous: string,
  stableFrames: number,
): Promise<Meta.Window> {
  clearNotifications();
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
  const stable = settled && frame === previous ? stableFrames + 1 : 0;
  console.info(
    `Preferences settle ${attempt}/150 mapped=${actor?.mapped ?? false} visible=${actor?.visible ?? false} frame=${frame} stable=${stable}`,
  );
  if (stable >= 3) {
    return window;
  }
  if (attempt === 150) {
    throw new Error(
      "Preferences window did not remain mapped with a stable frame for three frames",
    );
  }
  await sleep(100);
  return settlePreferencesAttempt(window, attempt + 1, frame, stable);
}

async function findPreferences(): Promise<Meta.Window> {
  const window = await findPreferencesAttempt(1);
  assert(window !== undefined, "Preferences window did not map");
  return window;
}

function settlePreferences(window: Meta.Window): Promise<Meta.Window> {
  return settlePreferencesAttempt(window, 1, "", 0);
}

async function preferencesWindow(): Promise<Meta.Window> {
  const window = await findPreferences();
  return settlePreferences(window);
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
  fixture(0, 2.71, new Date("2026-12-18T12:00:00Z"));
  fixture(1, 67_432.18, new Date("2026-12-18T12:00:00Z"));
  await sleep(500);
  assert(containsLabel(button, "USD/GEL"), "Fiat fixture value is not visible in the panel");
  assert(containsLabel(crypto, "BTC/USD"), "Crypto fixture value is not visible in the panel");
  await capturePanel(button);

  const target: unknown = button;
  assert(
    typeof target === "object" && target !== null && "menu" in target,
    "Indicator menu missing",
  );
  const menuValue: unknown = target.menu;
  assert(isIndicatorMenu(menuValue), "Unexpected menu");
  await capturePopup(menuValue);

  const found: unknown = Main.extensionManager.lookup(UUID);
  assert(typeof found === "object" && found !== null, "Extension unavailable");
  const extension: unknown = "stateObj" in found ? found.stateObj : found;
  assert(
    typeof extension === "object" && extension !== null && "openPreferences" in extension,
    "Extension preferences unavailable",
  );
  const { openPreferences } = extension;
  assert(typeof openPreferences === "function", "Preferences opener unavailable");
  checkpoint("Preferences launch requested");
  await Promise.resolve(openPreferences.call(extension));
  checkpoint("Preferences launch completed");
  const window = await preferencesWindow();
  const rect = window.get_frame_rect();
  assert(rect.width >= 500 && rect.height >= 400, "Preferences window too small");
  checkpoint(`Preferences capture starting frame=${JSON.stringify(rect)}`);
  await captureRegion(
    "preferences.png",
    rect.x - 24,
    rect.y - 24,
    rect.width + 48,
    rect.height + 48,
    { height: rect.height, width: rect.width, x: rect.x, y: rect.y },
  );
  checkpoint("Preferences PNG capture completed");
  checkpoint("MARKET_QUOTES_SCREENSHOTS_OK");
}

export function finish(): void {
  checkpoint("Market Quotes screenshot capture finished");
}
