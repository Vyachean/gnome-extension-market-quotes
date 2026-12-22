import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { ExtensionState } from "resource:///org/gnome/shell/misc/extensionUtils.js";

const uuid = "market-quotes@vyachean.github.io";
const expectedHash = GLib.getenv("MARKET_QUOTES_EXPECTED_HASH");
function fail(message: string): never {
  throw new Error(`Distribution settings assertion: ${message}`);
}

if (expectedHash === null || expectedHash.length === 0) {
  fail("expected archive hash is missing");
}
const expectedIndicators = [
  '{"api":"coinbase","coin":"BTC","currency":"GEL","show_base_currency":true}',
  "legacy-invalid-entry",
];
function readActiveState(value: unknown): number {
  if (
    typeof value !== "object" ||
    value === null ||
    !("ACTIVE" in value) ||
    typeof value.ACTIVE !== "number"
  ) {
    fail("GNOME Shell active state is unavailable");
  }
  return value.ACTIVE;
}

const activeState = readActiveState(ExtensionState);

function assertInstalledExtension(): void {
  const extension: unknown = Main.extensionManager.lookup(uuid);
  if (
    typeof extension !== "object" ||
    extension === null ||
    !("state" in extension) ||
    typeof extension.state !== "number" ||
    extension.state !== activeState
  ) {
    fail(`extension ${uuid} did not become active`);
  }
  if (
    !("metadata" in extension) ||
    typeof extension.metadata !== "object" ||
    extension.metadata === null ||
    !("uuid" in extension.metadata) ||
    !("version" in extension.metadata) ||
    extension.metadata.uuid !== uuid ||
    extension.metadata.version !== 116
  ) {
    fail("unexpected extension metadata");
  }
  const dataHome = GLib.getenv("XDG_DATA_HOME");
  if (
    !("path" in extension) ||
    typeof extension.path !== "string" ||
    dataHome === null ||
    !extension.path.startsWith(dataHome)
  ) {
    fail("extension source path is not in the disposable profile");
  }
  const [ok, contents] = Gio.File.new_for_path(
    GLib.build_filenamev([extension.path, "extension.js"]),
  ).load_contents(null);
  if (!ok || GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, contents) !== expectedHash) {
    fail("active extension source does not match installed archive");
  }
}

function assertSettingsAndIndicator(): void {
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
  if (settings.get_boolean("first-run")) {
    fail("first-run value changed");
  }
  const indicators = settings.get_strv("indicators");
  if (JSON.stringify(indicators) !== JSON.stringify(expectedIndicators)) {
    fail(`raw indicator values changed: ${JSON.stringify(indicators)}`);
  }
  const indicator: unknown = Main.panel.statusArea["market-quotes-indicator-0"];
  if (indicator === undefined || indicator === null) {
    fail("indicator 0 is missing");
  }
  print(`MARKET_QUOTES_DCONF_SHELL_OK ${uuid} 116 ${expectedHash}`);
}

export async function run(): Promise<void> {
  await new Promise<void>((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
  assertInstalledExtension();
  assertSettingsAndIndicator();
}
