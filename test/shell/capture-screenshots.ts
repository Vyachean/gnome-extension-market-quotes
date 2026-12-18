import Gio from "gi://Gio";
import type Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import Shell from "gi://Shell";
import St from "gi://St";
import type Meta from "gi://Meta";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";

const UUID = "market-quotes@vyachean.github.io";
function requireValue<T>(value: T | null | undefined, message: string): T {
  assert(value !== null && value !== undefined, message);
  return value;
}

const output = requireValue(
  GLib.getenv("SCREENSHOT_CAPTURE_DIR"),
  "SCREENSHOT_CAPTURE_DIR is required",
);
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

async function capture(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  anchor?: { x: number; y: number; width: number; height: number },
): Promise<void> {
  // oxlint-disable-next-line unicorn/prefer-global-this -- GJS compositor global has the stage API.
  const screenWidth = global.stage.get_width();
  // oxlint-disable-next-line unicorn/prefer-global-this -- GJS compositor global has the stage API.
  const screenHeight = global.stage.get_height();
  const monitors = Main.layoutManager.monitors;
  const monitor = monitors.find(
    (item) => x + width / 2 >= item.x && x + width / 2 < item.x + item.width &&
      y + height / 2 >= item.y && y + height / 2 < item.y + item.height,
  ) ?? monitors[0];
  assert(monitor !== undefined, `No monitor available for ${name}`);
  const requested = { x, y, width, height };
  const paddedLeft = Math.max(monitor.x, Math.floor(x));
  const paddedTop = Math.max(monitor.y, Math.floor(y));
  const paddedRight = Math.min(monitor.x + monitor.width, Math.ceil(x + width));
  const paddedBottom = Math.min(monitor.y + monitor.height, Math.ceil(y + height));
  const left = Math.max(0, paddedLeft);
  const top = Math.max(0, paddedTop);
  const right = Math.min(screenWidth, paddedRight);
  const bottom = Math.min(screenHeight, paddedBottom);
  console.info(`${name} crop geometry ${JSON.stringify({ requested, monitor, stage: { width: screenWidth, height: screenHeight }, clamped: { left, top, right, bottom } })}`);
  assert(right > left && bottom > top, `Invalid crop for ${name}`);
  if (anchor !== undefined) {
    assert(
      Math.min(right, anchor.x + anchor.width) > Math.max(left, anchor.x) &&
        Math.min(bottom, anchor.y + anchor.height) > Math.max(top, anchor.y),
      `${name} crop does not intersect its visible target`,
    );
  }
  const file = Gio.File.new_for_path(GLib.build_filenamev([output, name]));
  const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
  try {
    await Shell.Screenshot.new().screenshot_area(left, top, right - left, bottom - top, stream);
    assert(stream.close(null), `Could not close ${name}`);
    assert(
      file.query_info("standard::size", Gio.FileQueryInfoFlags.NONE, null).get_size() > 1000,
      `${name} is empty`,
    );
    GLib.file_set_contents(
      GLib.build_filenamev([output, name.replace(/\.png$/u, ".json")]),
      JSON.stringify({ height: bottom - top, width: right - left }),
    );
    console.info(`Captured ${name} ${right - left}x${bottom - top}`);
  } catch (error) {
    stream.close(null);
    throw error;
  }
}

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
  close: () => void;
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

function dismissOverlays(): void {
  Main.overview.hide();
  for (const source of Main.messageTray.getSources()) {
    for (const notification of source.notifications) {
      notification.destroy();
    }
  }
}

async function waitUntil(predicate: () => boolean, description: string): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (predicate()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- wait for a Shell state transition
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

export async function run(): Promise<void> {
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
  const [px, py] = button.get_transformed_position();
  const [pw] = button.get_transformed_size();
  assert(button.visible && pw > 0, "Fiat panel indicator is not mapped");
  await capture("panel.png", px - 190, py - 58, pw + 380, 140);

  const target: unknown = button;
  assert(
    typeof target === "object" && target !== null && "menu" in target,
    "Indicator menu missing",
  );
  const menuValue: unknown = target.menu;
  assert(isIndicatorMenu(menuValue), "Unexpected menu");
  const menu = menuValue;
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "quote popup mapping");
  await sleep(500);
  assert(countEntries(menu.actor) === 2, "Quote popup is missing its two calculator fields");
  const [popupX, popupY] = menu.actor.get_transformed_position();
  const [popupWidth, popupHeight] = menu.actor.get_transformed_size();
  const stageWidth = global.stage.get_width();
  const stageHeight = global.stage.get_height();
  const popupBounds = {
    x: popupX,
    y: popupY,
    width: popupWidth,
    height: popupHeight,
  };
  console.info(`popup settled geometry ${JSON.stringify({ popup: popupBounds, stage: { width: stageWidth, height: stageHeight }, mapped: menu.actor.mapped, visible: menu.actor.visible, opacity: menu.actor.opacity })}`);
  assert(menu.actor.visible && menu.actor.mapped && menu.actor.opacity > 0, "Quote popup is not visibly mapped");
  assert(popupWidth > 0 && popupHeight > 0, "Quote popup has empty transformed bounds");
  assert(
    Math.min(stageWidth, popupX + popupWidth) > Math.max(0, popupX) &&
      Math.min(stageHeight, popupY + popupHeight) > Math.max(0, popupY),
    "Quote popup does not intersect the stage",
  );
  await capture("popup.png", popupX - 80, popupY - 50, popupWidth + 160, popupHeight + 100, popupBounds);
  menu.close();

  const found: unknown = Main.extensionManager.lookup(UUID);
  assert(typeof found === "object" && found !== null, "Extension unavailable");
  const extension: unknown = "stateObj" in found ? found.stateObj : found;
  assert(
    typeof extension === "object" && extension !== null && "openPreferences" in extension,
    "Extension preferences unavailable",
  );
  const { openPreferences } = extension;
  assert(typeof openPreferences === "function", "Preferences opener unavailable");
  openPreferences.call(extension);
  let window: Meta.Window | undefined;
  await waitUntil(() => {
    window =
      // oxlint-disable-next-line unicorn/prefer-global-this -- GJS compositor global exposes window actors.
      global
        .get_window_actors()
        .map((actor) => actor.meta_window)
        .find((item) => item !== null && item.get_title().includes("Market Quotes")) ?? undefined;
    return window !== undefined;
  }, "preferences window");
  await sleep(800);
  const rect = requireValue(window, "Preferences window missing").get_frame_rect();
  assert(rect.width >= 500 && rect.height >= 400, "Preferences window too small");
  await capture("preferences.png", rect.x - 24, rect.y - 24, rect.width + 48, rect.height + 48);
  console.info("MARKET_QUOTES_SCREENSHOTS_OK");
}

export function finish(): void {
  console.info("Market Quotes screenshot capture finished");
}
