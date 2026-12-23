import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type { getJSON } from "../../src/http.js";
import {
  loadProviderCatalog,
  readCachedProviderCatalog,
  setCatalogFetcherForTests,
} from "../../src/prefs/provider-catalog.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

const response = {
  error: [],
  result: {
    XXBTZUSD: {
      altname: "XBTUSD",
      base: "XXBT",
      quote: "ZUSD",
      status: "online",
      wsname: "XBT/USD",
    },
  },
};

export async function checkPersistentCatalogIo(): Promise<void> {
  const temp = `${GLib.get_user_cache_dir()}/market-quotes-test-${GLib.uuid_string_random()}`;
  GLib.mkdir_with_parents(temp, 0o700);
  const cacheRoot = temp;
  assert(GLib.setenv("XDG_CACHE_HOME", cacheRoot, true), "Could not set isolated cache path");
  setCatalogFetcherForTests((() => Promise.resolve(response)) as typeof getJSON, false, true);
  await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  setCatalogFetcherForTests(undefined);
  assert(
    (await readCachedProviderCatalog("kraken", "BTC")) !== undefined,
    "Cold cache directory did not persist and reopen the catalog",
  );

  const target = `${temp}/target`;
  GLib.mkdir_with_parents(target, 0o700);
  const sentinel = Gio.File.new_for_path(`${target}/sentinel`);
  sentinel.replace_contents("untouched", null, false, Gio.FileCreateFlags.PRIVATE, null);
  const linkedRoot = `${temp}/linked-root`;
  GLib.mkdir_with_parents(linkedRoot, 0o700);
  const linkedDir = Gio.File.new_for_path(`${linkedRoot}/market-quotes`);
  linkedDir.make_symbolic_link(target, null);
  GLib.setenv("XDG_CACHE_HOME", linkedRoot, true);
  setCatalogFetcherForTests((() => Promise.resolve(response)) as typeof getJSON, false, true);
  await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  assert(
    !Gio.File.new_for_path(`${target}/provider-catalog-v1.json`).query_exists(null),
    "Symlink cache directory was followed",
  );

  GLib.setenv("XDG_CACHE_HOME", cacheRoot, true);
  const cacheDir = `${cacheRoot}/market-quotes`;
  const cacheFile = Gio.File.new_for_path(`${cacheDir}/provider-catalog-v1.json`);
  cacheFile.delete(null);
  cacheFile.make_symbolic_link(sentinel.get_path() ?? "", null);
  setCatalogFetcherForTests((() => Promise.resolve(response)) as typeof getJSON, false, true);
  await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  const [, contents] = sentinel.load_contents(null);
  assert(new TextDecoder().decode(contents) === "untouched", "Symlink cache file target changed");
  GLib.rmdir(temp);
}

await checkPersistentCatalogIo();
