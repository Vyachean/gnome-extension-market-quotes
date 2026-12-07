import Gio from "gi://Gio";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";
import { ExtensionState } from "resource:///org/gnome/shell/misc/extensionUtils.js";
import { assert } from "./assert.js";

const UUID = "bitcoin-markets@ottoallmendinger.github.com";
const PREFIX = "bitcoin-market-indicator-";
export const METRICS = {};

async function until(predicate: () => boolean, description: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- wait for a real Shell state transition
    await Scripting.sleep(100);
  }
  throw new Error(`Timed out: ${description}`);
}

function state(): ExtensionState | undefined {
  return Main.extensionManager.lookup(UUID)?.state;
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
  await until(
    () => state() === (enabled ? ExtensionState.ACTIVE : ExtensionState.INACTIVE),
    "extension state",
  );
}

function config(base: string, quote: string): string {
  return JSON.stringify({ api: "coinbase", base, format: "{b}/{q} {v}", quote });
}

async function checkSettings(settings: Gio.Settings, valid: readonly [string, string]): Promise<void> {
  const [first, second] = valid;
  settings.set_strv("indicators", [...valid]);
  await count(2);
  const initialButton = Main.panel.statusArea[`${PREFIX}0`];
  settings.set_strv("indicators", [second, first]);
  await count(2);
  assert(Main.panel.statusArea[`${PREFIX}0`] === initialButton, "Unnecessary indicator recreation");
  settings.set_strv("indicators", [first, "invalid JSON", second]);
  await count(2);
  assert(settings.get_strv("indicators")[1] === "invalid JSON", "Malformed settings silently overwritten");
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
  await Scripting.sleep(200);
  assert(indicators().length === 0, "Settings callback survives disable");
  await toggle(true);
  await count(1);
  settings.set_strv("indicators", [...valid]);
  await count(2);
}

export async function run(): Promise<void> {
  await until(() => state() === ExtensionState.ACTIVE, "initial activation");
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.bitcoin-markets" });
  const original = settings.get_strv("indicators");
  const firstRun = settings.get_boolean("first-run");
  const valid: [string, string] = [config("BTC", "GEL"), config("ETH", "USD")];
  try {
    settings.set_boolean("first-run", false);
    await checkSettings(settings, valid);
    for (let cycle = 0; cycle < 3; cycle += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- test sequential enable/disable cycles
      await checkCycle(settings, valid);
    }
    console.log("BITCOIN_SHELL_SMOKE_OK");
  } finally {
    if (state() === ExtensionState.ACTIVE) {
      await toggle(false);
    }
    await count(0);
    settings.set_strv("indicators", original);
    settings.set_boolean("first-run", firstRun);
  }
}
