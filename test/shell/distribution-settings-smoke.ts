import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { ExtensionState } from "resource:///org/gnome/shell/misc/extensionUtils.js";

const uuid = "market-quotes@vyachean.github.io";
const expectedHash = GLib.getenv("MARKET_QUOTES_EXPECTED_HASH");
const expectedVersionName = GLib.getenv("MARKET_QUOTES_EXPECTED_VERSION_NAME");
const expectedVersion = GLib.getenv("MARKET_QUOTES_EXPECTED_VERSION");
const expectedMetadata = GLib.getenv("MARKET_QUOTES_EXPECTED_METADATA");
const expectedExtension = GLib.getenv("MARKET_QUOTES_EXPECTED_EXTENSION");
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

function assertMetadata(extension: Record<string, unknown>): void {
  if (
    typeof extension["metadata"] !== "object" ||
    extension["metadata"] === null ||
    !("uuid" in extension["metadata"]) ||
    extension["metadata"].uuid !== uuid ||
    !("version-name" in extension["metadata"]) ||
    extension["metadata"]["version-name"] !== expectedVersionName ||
    (expectedVersion !== "" &&
      (!("version" in extension["metadata"]) ||
        String(extension["metadata"].version) !== expectedVersion))
  ) {
    fail("unexpected extension metadata");
  }
}

function assertProfilePath(extension: Record<string, unknown>): string {
  const dataHome = GLib.getenv("XDG_DATA_HOME");
  if (
    typeof extension["path"] !== "string" ||
    dataHome === null ||
    !extension["path"].startsWith(dataHome)
  ) {
    fail("extension source path is not in the disposable profile");
  }
  return extension["path"];
}

function assertArchiveContents(path: string): void {
  const [ok, contents] = Gio.File.new_for_path(
    GLib.build_filenamev([path, "extension.js"]),
  ).load_contents(null);
  if (!ok || GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, contents) !== expectedHash) {
    fail("active extension source does not match installed archive");
  }
  const [metadataOk, metadataContents] = Gio.File.new_for_path(
    GLib.build_filenamev([path, "metadata.json"]),
  ).load_contents(null);
  if (
    !metadataOk ||
    expectedMetadata === null ||
    GLib.base64_encode(metadataContents) !== expectedMetadata
  ) {
    fail("installed metadata does not match archive metadata exactly");
  }
  if (expectedExtension === null || GLib.base64_encode(contents) !== expectedExtension) {
    fail("installed extension.js does not match archive exactly");
  }
}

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
  assertMetadata(extension);
  assertArchiveContents(assertProfilePath(extension));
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
  print(`MARKET_QUOTES_DCONF_SHELL_OK ${uuid} ${expectedVersionName} ${expectedHash}`);
}

export async function run(): Promise<void> {
  const deadline = GLib.get_monotonic_time() + 10_000_000;
  let lastAssertion = "no assertion was attempted";
  while (GLib.get_monotonic_time() < deadline) {
    try {
      assertInstalledExtension();
      assertSettingsAndIndicator();
      return;
    } catch (error) {
      lastAssertion = String(error).slice(0, 512);
      // oxlint-disable-next-line eslint/no-await-in-loop -- retry while Shell transitions the extension to active
      await new Promise<void>((resolve) => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
          resolve();
          return GLib.SOURCE_REMOVE;
        });
      });
    }
  }
  fail(
    `extension or indicator did not become ready within 10 seconds; last assertion: ${lastAssertion}`,
  );
}
