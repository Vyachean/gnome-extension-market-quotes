import Gio from "gi://Gio";
import Clutter from "gi://Clutter";
import St from "gi://St";
import Shell from "gi://Shell";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import GLib from "gi://GLib";
import { ExtensionState } from "resource:///org/gnome/shell/misc/extensionUtils.js";
import { assert } from "./assert.js";
import { MAX_ACTIVE_INDICATORS } from "../../src/settings.js";
import type { MarketIndicator } from "../../src/market-indicator.js";
import { checkPopupAlignments } from "./popup-alignment.js";
import { checkFrankfurterIndicator } from "./frankfurter-indicator-smoke.js";
const UUID = "market-quotes@vyachean.github.io";
const PREFIX = "market-quotes-indicator-";
export const METRICS = {};
function readStateEnum(value: unknown): { active: number; inactive: number } {
  if (
    typeof value !== "object" ||
    value === null ||
    !("ACTIVE" in value) ||
    !("INACTIVE" in value) ||
    typeof value.ACTIVE !== "number" ||
    typeof value.INACTIVE !== "number"
  ) {
    throw new TypeError("GNOME 51 extension states unavailable");
  }
  return { active: value.ACTIVE, inactive: value.INACTIVE };
}
const states = readStateEnum(ExtensionState);
function hasPriceUpdate(
  value: unknown,
): value is Pick<
  MarketIndicator,
  "onUpdatePriceData" | "onUpdateError" | "options" | "setOptions"
> {
  return (
    typeof value === "object" &&
    value !== null &&
    "onUpdatePriceData" in value &&
    typeof value.onUpdatePriceData === "function" &&
    "onUpdateError" in value &&
    typeof value.onUpdateError === "function" &&
    "options" in value &&
    "setOptions" in value
  );
}
function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}
async function until(predicate: () => boolean, description: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- wait for a real Shell state transition
    await wait(100);
  }
  throw new Error(`Timed out: ${description}`);
}
function state(): unknown {
  const extension: unknown = Main.extensionManager.lookup(UUID);
  if (typeof extension !== "object" || extension === null || !("state" in extension)) {
    return undefined;
  }
  return extension.state;
}
function indicators(): string[] {
  return Object.keys(Main.panel.statusArea).filter((key) => key.startsWith(PREFIX));
}
async function count(expected: number): Promise<void> {
  await until(() => indicators().length === expected, `expected ${expected} indicators`);
}
async function toggle(enabled: boolean): Promise<void> {
  const accepted = enabled
    ? Main.extensionManager.enableExtension(UUID)
    : Main.extensionManager.disableExtension(UUID);
  assert(accepted, "Extension manager rejected state change");
  await until(() => state() === (enabled ? states.active : states.inactive), "extension state");
}
function config(base: string, quote: string): string {
  return JSON.stringify({ api: "coinbase", base, format: "{b}/{q} {v}", quote });
}
function hasLabel(index: number, prefix: string): boolean {
  const button: unknown = Main.panel.statusArea[`${PREFIX}${index}`];
  if (!(button instanceof St.Widget)) {
    return false;
  }
  const layout = button.get_first_child();
  if (!(layout instanceof St.BoxLayout)) {
    return false;
  }
  return layout
    .get_children()
    .some((child) => child instanceof St.Label && child.text.startsWith(prefix));
}

async function checkCalculatorInput(base: St.Entry, quote: St.Entry): Promise<void> {
  base.text = "1.25";
  const previousQuote = quote.text;
  base.clutter_text.insert_text("abc", -1);
  assert(
    base.text === "1.25" && quote.clutter_text.get_text() === previousQuote,
    "Invalid insertion changed values",
  );
  base.clutter_text.insert_text("0", -1);
  assert(base.clutter_text.get_text() === "1.250", "Valid insertion was rejected");
  base.clutter_text.grab_key_focus();
  const keyboard = Shell.Global.get()
    .stage.context.get_backend()
    .get_default_seat()
    .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  const { PRESSED, RELEASED } = Clutter.KeyState;
  const { KEY_Control_L, KEY_a } = Clutter;
  keyboard.notify_keyval(GLib.get_monotonic_time(), KEY_Control_L, PRESSED);
  keyboard.notify_keyval(GLib.get_monotonic_time(), KEY_a, PRESSED);
  keyboard.notify_keyval(GLib.get_monotonic_time(), KEY_a, RELEASED);
  keyboard.notify_keyval(GLib.get_monotonic_time(), KEY_Control_L, RELEASED);
  await until(() => base.clutter_text.get_selection() === base.text, "calculator select all");
}

async function checkRefreshMenu(): Promise<void> {
  const button = Main.panel.statusArea[`${PREFIX}0`];
  assert(button instanceof St.Widget && "menu" in button, "Indicator menu unavailable");
  const menu: unknown = button.menu;
  assert(menu instanceof PopupMenu.PopupMenu, "Indicator uses a non-native popup menu");
  const labels = menu.box
    .get_children()
    .flatMap((item) => (item instanceof PopupMenu.PopupMenuItem ? [item.label.text] : []));
  assert(labels.includes("Refresh"), "Native menu has no Refresh action");
  assert(labels.indexOf("Refresh") < labels.indexOf("Settings"), "Refresh is below Settings");
  const entries = menu.box
    .get_children()
    .flatMap((item) =>
      item instanceof PopupMenu.PopupBaseMenuItem
        ? item.get_children().filter((child) => child instanceof St.Entry)
        : [],
    );
  assert(entries.length === 2, "Calculator does not expose two native entries");
  const [base, quote] = entries;
  assert(base instanceof St.Entry && quote instanceof St.Entry, "Calculator entries unavailable");
  menu.open();
  await wait(200);
  await checkPopupAlignments(wait);
  const initialWidth = menu.actor.get_width();
  base.text = "123456789012345678901234567890";
  await wait(200);
  const typedWidth = menu.actor.get_width();
  const extension: unknown = Main.extensionManager.lookup(UUID).stateObj;
  assert(
    typeof extension === "object" && extension !== null && "indicatorCollection" in extension,
    "Indicator collection unavailable",
  );
  const collection: unknown = extension.indicatorCollection;
  assert(
    typeof collection === "object" &&
      collection !== null &&
      "indicators" in collection &&
      Array.isArray(collection.indicators),
    "Indicators unavailable",
  );
  const indicator: unknown = collection.indicators[0];
  assert(hasPriceUpdate(indicator), "Indicator update unavailable");
  const status = menu.box
    .get_children()
    .find(
      (item) =>
        item instanceof PopupMenu.PopupMenuItem && item.label.text.includes("Last received quote"),
    );
  assert(status instanceof PopupMenu.PopupMenuItem, "Popup reference status unavailable");
  indicator.options.api = "frankfurter";
  indicator.options.show_change = true;
  indicator.setOptions(indicator.options);
  await checkFrankfurterIndicator(indicator, status.label, base, quote, wait);
  indicator.onUpdatePriceData([{ date: new Date(), value: 123_456.789 }]);
  await wait(200);
  const updatedWidth = menu.actor.get_width();
  assert(
    Math.abs(initialWidth - typedWidth) <= 1 && Math.abs(initialWidth - updatedWidth) <= 1,
    `Calculator popup widths changed: initial=${initialWidth}, typed=${typedWidth}, updated=${updatedWidth}`,
  );
  base.text = "1.25";
  assert(base.text === "1.25", "Base entry rejected typed text");
  assert(menu.isOpen, "Typing in calculator closed the popup");
  quote.text = "2.5";
  assert(quote.text === "2.5", "Quote entry rejected typed text");
  await checkCalculatorInput(base, quote);
  menu.close();
}
async function checkConfig(settings: Gio.Settings, rows: readonly [string, string]): Promise<void> {
  const [first, second] = rows;
  settings.set_strv("indicators", [...rows]);
  await count(2);
  await checkRefreshMenu();
  await until(() => hasLabel(0, "BTC/GEL"), "initial BTC/GEL label");
  const initialButton = Main.panel.statusArea[`${PREFIX}0`];
  settings.set_strv("indicators", [first, second, first]);
  await count(3);
  assert(Main.panel.statusArea[`${PREFIX}0`] === initialButton, "Indicator recreated on add");
  settings.set_strv("indicators", [...rows]);
  await count(2);
  assert(Main.panel.statusArea[`${PREFIX}0`] === initialButton, "Indicator recreated on remove");
  settings.set_strv("indicators", [second, first]);
  await until(() => hasLabel(0, "ETH/USD") && hasLabel(1, "BTC/GEL"), "reordered labels");
  assert(Main.panel.statusArea[`${PREFIX}0`] === initialButton, "Unnecessary indicator recreation");
  settings.set_strv("indicators", [first, "invalid JSON", second]);
  await until(() => hasLabel(0, "BTC/GEL") && hasLabel(1, "ETH/USD"), "valid labels");
  assert(settings.get_strv("indicators")[1] === "invalid JSON", "Malformed settings overwritten");
  settings.set_strv("indicators", []);
  await count(0);
  settings.set_strv("indicators", [...rows]);
  await count(2);
}
async function checkCycle(settings: Gio.Settings, valid: readonly [string, string]): Promise<void> {
  await toggle(false);
  await count(0);
  const [first] = valid;
  settings.set_strv("indicators", [first]);
  await wait(200);
  assert(indicators().length === 0, "Settings callback survives disable");
  await toggle(true);
  await count(1);
  settings.set_strv("indicators", [...valid]);
  await count(2);
}
async function checkLimit(settings: Gio.Settings, rows: readonly [string, string]): Promise<void> {
  const [first, second] = rows;
  const start = GLib.get_monotonic_time();
  const raw = [...Array.from({ length: MAX_ACTIVE_INDICATORS }, () => first), second];
  settings.set_strv("indicators", raw);
  await count(MAX_ACTIVE_INDICATORS);
  const populated = GLib.get_monotonic_time();
  assert(settings.get_strv("indicators").length === raw.length, "Overflow settings were deleted");
  assert(settings.get_strv("indicators").at(-1) === second, "Overflow settings were modified");
  settings.set_strv("indicators", [...rows]);
  await count(rows.length);
  const restored = GLib.get_monotonic_time();
  print(
    `MARKET_QUOTES_CAPACITY_METRICS ${JSON.stringify({
      activateMicroseconds: populated - start,
      activeIndicators: MAX_ACTIVE_INDICATORS,
      restoreMicroseconds: restored - populated,
    })}`,
  );
}
async function checkMigratedSettings(settings: Gio.Settings): Promise<void> {
  await toggle(false);
  await count(0);
  const legacy = JSON.stringify({
    api: "coinbase",
    coin: "BTC",
    currency: "GEL",
    show_base_currency: true,
  });
  settings.set_strv("indicators", [legacy, "invalid JSON"]);
  settings.set_boolean("first-run", true);
  await toggle(true);
  await count(1);
  await until(() => hasLabel(0, "BTC/GEL"), "migrated legacy settings");
  assert(settings.get_strv("indicators")[0] === legacy, "Legacy settings overwritten");
  assert(settings.get_strv("indicators")[1] === "invalid JSON", "Malformed legacy row removed");
  assert(!settings.get_boolean("first-run"), "First-run completion not recorded");
  await toggle(false);
  settings.set_strv("indicators", []);
  settings.set_boolean("first-run", true);
  await toggle(true);
  await count(0);
  assert(settings.get_strv("indicators").length === 0, "Explicit empty configuration overwritten");
  assert(!settings.get_boolean("first-run"), "Empty configuration did not finish first run");
}
export async function run(): Promise<void> {
  await until(() => state() === states.active, "initial activation");
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
  const original = settings.get_strv("indicators");
  const firstRun = settings.get_boolean("first-run");
  const valid: [string, string] = [config("BTC", "GEL"), config("ETH", "USD")];
  try {
    settings.set_boolean("first-run", false);
    await checkConfig(settings, valid);
    await checkLimit(settings, valid);
    for (let cycle = 0; cycle < 10; cycle += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- test sequential enable/disable cycles
      await checkCycle(settings, valid);
    }
    await checkMigratedSettings(settings);
    print("MARKET_QUOTES_SHELL_SMOKE_OK");
  } finally {
    if (state() === states.active) {
      await toggle(false);
    }
    await count(0);
    settings.set_strv("indicators", original);
    settings.set_boolean("first-run", firstRun);
  }
}
