import Gio from "gi://Gio";
import St from "gi://St";
import Clutter from "gi://Clutter";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import GLib from "gi://GLib";
import { ExtensionState } from "resource:///org/gnome/shell/misc/extensionUtils.js";
import { assert } from "./assert.js";
import { checkCalculatorLayout } from "./calculator-layout-smoke.js";
import { isAmountEditingValue, selectAllOnControlA } from "../../src/quick-calculator-view.js";
import { MAX_ACTIVE_INDICATORS } from "../../src/settings.js";

const UUID = "market-quotes@vyachean.github.io";
const PREFIX = "market-quotes-indicator-";
export const METRICS = {};

// GNOME 51 renamed these states; the GIR package still exposes the old enum names.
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

function checkEditingGrammar(decimalSeparator: string): void {
  for (const value of ["", ".", "1.", "1e"]) {
    assert(isAmountEditingValue(value, decimalSeparator), `Editing state ${value} was rejected`);
  }
  for (const value of [".e", ".e+"]) {
    assert(
      !isAmountEditingValue(value, decimalSeparator),
      `Invalid editing state ${value} was accepted`,
    );
  }
}

function checkRefreshMenu(): void {
  const button = Main.panel.statusArea[`${PREFIX}0`];
  assert(button instanceof St.Widget && "menu" in button, "Indicator menu unavailable");
  const menu: unknown = button.menu;
  assert(menu instanceof PopupMenu.PopupMenu, "Indicator uses a non-native popup menu");
  const labels = menu.box.get_children().flatMap((item) => {
    if (item instanceof PopupMenu.PopupMenuItem) {
      return [item.label.text];
    }
    return [];
  });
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
  const decimalSeparator =
    new Intl.NumberFormat().formatToParts(1.1).find((part) => part.type === "decimal")?.value ??
    ".";
  checkEditingGrammar(decimalSeparator);
  for (const entry of [base, quote]) {
    const text = entry.clutter_text;
    text.text = "12";
    assert(
      selectAllOnControlA(text, Clutter.KEY_a, true),
      "Ctrl+A was not handled in calculator entry",
    );
    assert(text.get_selection() === "12", "Ctrl+A did not select the full amount");
    text.text = "12";
    text.set_selection(1, 2);
    text.insert_text(`${decimalSeparator}5`, 1);
    const expected = `1${decimalSeparator}5`;
    assert(text.get_text() === expected, "Numeric input did not replace selected text");
    const beforePaste = text.get_text();
    text.set_selection(0, text.text.length);
    text.insert_text("oops", text.text.length);
    assert(text.get_text() === beforePaste, "Malformed pasted input changed the amount");
    assert(text.get_selection() === beforePaste, "Rejected paste did not preserve the selection");
    text.set_cursor_position(text.text.length);
    text.insert_text("e+2", text.text.length);
    assert(text.get_text() === `${beforePaste}e+2`, "Valid scientific notation was rejected");
    text.set_selection(0, -1);
    text.insert_text(`0${decimalSeparator}25`, 0);
    assert(text.get_text() === `0${decimalSeparator}25`, "Selection replacement failed");
  }
  menu.open();
  base.text = "1.25";
  assert(base.text === "1.25", "Base entry rejected typed text");
  assert(menu.isOpen, "Typing in calculator closed the popup");
  quote.text = "2.5";
  assert(quote.text === "2.5", "Quote entry rejected typed text");
  menu.close();
}

async function checkSettings(
  settings: Gio.Settings,
  valid: readonly [string, string],
): Promise<void> {
  const [first, second] = valid;
  settings.set_strv("indicators", [...valid]);
  await count(2);
  checkRefreshMenu();
  await until(() => hasLabel(0, "BTC/GEL"), "initial BTC/GEL label");
  const initialButton = Main.panel.statusArea[`${PREFIX}0`];
  settings.set_strv("indicators", [first, second, first]);
  await count(3);
  assert(Main.panel.statusArea[`${PREFIX}0`] === initialButton, "Indicator recreated on add");
  settings.set_strv("indicators", [...valid]);
  await count(2);
  assert(Main.panel.statusArea[`${PREFIX}0`] === initialButton, "Indicator recreated on remove");
  settings.set_strv("indicators", [second, first]);
  await until(() => hasLabel(0, "ETH/USD") && hasLabel(1, "BTC/GEL"), "reordered labels");
  assert(Main.panel.statusArea[`${PREFIX}0`] === initialButton, "Unnecessary indicator recreation");
  settings.set_strv("indicators", [first, "invalid JSON", second]);
  await until(
    () => hasLabel(0, "BTC/GEL") && hasLabel(1, "ETH/USD"),
    "valid labels after invalid row",
  );
  assert(
    settings.get_strv("indicators")[1] === "invalid JSON",
    "Malformed settings silently overwritten",
  );
  settings.set_strv("indicators", []);
  await count(0);
  settings.set_strv("indicators", [...valid]);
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

async function checkCapacity(
  settings: Gio.Settings,
  valid: readonly [string, string],
): Promise<void> {
  const [first, second] = valid;
  const start = GLib.get_monotonic_time();
  const raw = [...Array.from({ length: MAX_ACTIVE_INDICATORS }, () => first), second];
  settings.set_strv("indicators", raw);
  await count(MAX_ACTIVE_INDICATORS);
  const populated = GLib.get_monotonic_time();
  assert(settings.get_strv("indicators").length === raw.length, "Overflow settings were deleted");
  assert(settings.get_strv("indicators").at(-1) === second, "Overflow settings were modified");
  settings.set_strv("indicators", [...valid]);
  await count(valid.length);
  const restored = GLib.get_monotonic_time();
  // Report elapsed time, not CPU time; keep these observations out of pass/fail thresholds.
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
    await checkSettings(settings, valid);
    await checkCalculatorLayout();
    await checkCapacity(settings, valid);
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
