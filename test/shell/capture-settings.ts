import GLib from "gi://GLib";
import { assert } from "./assert.js";
import { checkpoint } from "./capture-boundary.js";

export function assertSharedDemoSettings(): void {
  const [success, stdout, stderr] = GLib.spawn_sync(
    null,
    ["gsettings", "get", "org.gnome.shell.extensions.market-quotes", "indicators"],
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
  const settingsOutput = new TextDecoder().decode(stdout);
  assert(
    settingsOutput.includes("USD") && settingsOutput.includes("GEL"),
    "Shared settings are missing USD/GEL",
  );
  assert(
    settingsOutput.includes("BTC") && settingsOutput.includes("USD"),
    "Shared settings are missing BTC/USD",
  );
  checkpoint("Separate preferences process can read both configured indicators");
}
