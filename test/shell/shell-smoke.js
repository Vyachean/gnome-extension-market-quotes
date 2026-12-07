import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";
import { ExtensionState } from "resource:///org/gnome/shell/misc/extensionUtils.js";

const UUID = "bitcoin-markets@ottoallmendinger.github.com";
const PREFIX = "bitcoin-market-indicator-";
export const METRICS = {};

function assert(condition, description) {
  if (!condition) throw new Error(description);
}

async function until(predicate, description) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await Scripting.sleep(100);
  }
  throw new Error("Timed out: " + description);
}

function state() {
  return Main.extensionManager.lookup(UUID)?.state;
}

function indicators() {
  return Object.keys(Main.panel.statusArea).filter(key => key.startsWith(PREFIX));
}

async function count(expected) {
  await until(() => indicators().length === expected, "expected " + expected + " indicators");
}

async function toggle(enabled) {
  const accepted = enabled
    ? Main.extensionManager.enableExtension(UUID)
    : Main.extensionManager.disableExtension(UUID);
  assert(accepted, "Extension manager rejected state change");
  await until(() => state() === (enabled ? ExtensionState.ACTIVE : ExtensionState.INACTIVE), "extension state");
}

function config(base, quote) {
  return JSON.stringify({ api: "coinbase", base, quote, format: "{b}/{q} {v}" });
}

export async function run() {
  await until(() => state() === ExtensionState.ACTIVE, "initial activation");
  const settings = Main.extensionManager.lookup(UUID).stateObj.getSettings();
  const original = settings.get_strv("indicators");
  const firstRun = settings.get_boolean("first-run");
  const valid = [config("BTC", "GEL"), config("ETH", "USD")];
  try {
    settings.set_boolean("first-run", false);
    settings.set_strv("indicators", valid);
    await count(2);
    const initialButton = Main.panel.statusArea[PREFIX + "0"];
    settings.set_strv("indicators", [valid[1], valid[0]]);
    await count(2);
    assert(Main.panel.statusArea[PREFIX + "0"] === initialButton, "Unnecessary indicator recreation");
    settings.set_strv("indicators", [valid[0], "invalid JSON", valid[1]]);
    await count(2);
    assert(settings.get_strv("indicators")[1] === "invalid JSON", "Malformed settings silently overwritten");
    settings.set_strv("indicators", []);
    await count(0);
    settings.set_strv("indicators", valid);
    await count(2);
    for (let cycle = 0; cycle < 3; cycle += 1) {
      await toggle(false);
      await count(0);
      settings.set_strv("indicators", [valid[0]]);
      await Scripting.sleep(200);
      assert(indicators().length === 0, "Settings callback survives disable");
      await toggle(true);
      await count(1);
      settings.set_strv("indicators", valid);
      await count(2);
    }
    print("BITCOIN_SHELL_SMOKE_OK");
  } finally {
    if (state() === ExtensionState.ACTIVE) await toggle(false);
    await count(0);
    settings.set_strv("indicators", original);
    settings.set_boolean("first-run", firstRun);
  }
}
