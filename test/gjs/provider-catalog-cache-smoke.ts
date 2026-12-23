import Gio from "gi://Gio";
import GLib from "gi://GLib";
import {
  loadProviderCatalog,
  readCachedProviderCatalog,
  setCatalogFetcherForTests,
} from "../../src/prefs/provider-catalog.js";
import { createCatalogSaver } from "../../src/prefs/provider-catalog-cache-io.js";
import { catalogCandidates } from "../../src/prefs/catalog-candidates.js";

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

async function checkConcurrentSave(): Promise<void> {
  let writes = 0;
  let releaseWrite: (() => void) | undefined;
  const saver = createCatalogSaver(() => {
    writes += 1;
    if (writes === 1) {
      return new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
    }
    return Promise.resolve();
  });
  const firstSave = saver();
  await Promise.resolve();
  const concurrentSave = saver();
  releaseWrite?.();
  await Promise.all([firstSave, concurrentSave]);
  assert(writes === 2, "Concurrent dirty cache save did not drain a fresh snapshot");
}

async function checkColdWrite(cacheRoot: string): Promise<void> {
  setCatalogFetcherForTests(() => Promise.resolve(response), false, true);
  await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  setCatalogFetcherForTests(undefined);
  const cacheDir = `${cacheRoot}/market-quotes`;
  const cachePath = `${cacheDir}/provider-catalog-v1.json`;
  assert(
    Gio.File.new_for_path(cacheDir).query_exists(null),
    "Private cache directory was not created",
  );
  assert(
    Gio.File.new_for_path(cachePath).query_exists(null),
    "Cache file was not written immediately",
  );
  setCatalogFetcherForTests(undefined);
  assert(
    (await readCachedProviderCatalog("kraken", "BTC")) !== undefined,
    "Cold cache directory did not persist and reopen the catalog",
  );
}

async function checkFrankfurterCatalog(): Promise<void> {
  setCatalogFetcherForTests(
    () =>
      Promise.resolve([
        { base: "USD", date: "2026-12-22", quote: "XAU", rate: 0.0002 },
        { base: "USD", date: "2026-12-23", quote: "GEL", rate: 2.58 },
        { base: "USD", date: "2026-12-23", quote: "USD", rate: 1 },
      ]),
    false,
    false,
  );
  const result = await loadProviderCatalog("frankfurter", "USD", new Gio.Cancellable());
  assert(
    result.catalog.kind === "base-quotes" && result.catalog.base === "USD",
    "Frankfurter catalog lost its returned base identity",
  );
  const suggestions = catalogCandidates(result.catalog, "quote", "", "USD");
  assert(suggestions.join(",") === "GEL,XAU", "Frankfurter quote suggestions were not sorted");
  assert(
    catalogCandidates(result.catalog, "quote", "", "EUR").length === 0,
    "Frankfurter suggestions ignored the selected base",
  );

  setCatalogFetcherForTests(
    () => Promise.resolve([{ base: "USD", date: "2026-02-30", quote: "GEL", rate: 2.58 }]),
    false,
    false,
  );
  let failedClosed = false;
  try {
    await loadProviderCatalog("frankfurter", "USD", new Gio.Cancellable());
  } catch {
    failedClosed = true;
  }
  assert(failedClosed, "Malformed Frankfurter response was accepted by the catalog loader");
  setCatalogFetcherForTests(undefined);
}

export async function checkPersistentCatalogIo(): Promise<void> {
  const originalCacheHome = GLib.getenv("XDG_CACHE_HOME");
  const temp = `${GLib.get_user_cache_dir()}/market-quotes-test-${GLib.uuid_string_random()}`;
  GLib.mkdir_with_parents(temp, 0o700);
  const cacheRoot = temp;
  try {
    assert(GLib.setenv("XDG_CACHE_HOME", cacheRoot, true), "Could not set isolated cache path");
    let failures = 0;
    setCatalogFetcherForTests(() => {
      failures += 1;
      return Promise.reject(new Error("offline"));
    });
    try {
      await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
    } catch {
      // Expected first failed request.
    }
    try {
      await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
    } catch {
      // Expected request to be rejected during its backoff window.
    }
    assert(failures === 1, "Failed catalog request was not backed off");
    await checkFrankfurterCatalog();
    await checkColdWrite(cacheRoot);
    const cacheDir = `${cacheRoot}/market-quotes`;
    const target = `${temp}/target`;
    GLib.mkdir_with_parents(target, 0o700);
    const sentinel = Gio.File.new_for_path(`${target}/sentinel`);
    sentinel.replace_contents("untouched", null, false, Gio.FileCreateFlags.PRIVATE, null);
    const linkedRoot = `${temp}/linked-root`;
    GLib.mkdir_with_parents(linkedRoot, 0o700);
    const linkedDir = Gio.File.new_for_path(`${linkedRoot}/market-quotes`);
    linkedDir.make_symbolic_link(target, null);
    GLib.setenv("XDG_CACHE_HOME", linkedRoot, true);
    setCatalogFetcherForTests(() => Promise.resolve(response), false, true);
    await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
    assert(
      !Gio.File.new_for_path(`${target}/provider-catalog-v1.json`).query_exists(null),
      "Symlink cache directory was followed",
    );

    GLib.setenv("XDG_CACHE_HOME", cacheRoot, true);
    const cacheFile = Gio.File.new_for_path(`${cacheDir}/provider-catalog-v1.json`);
    cacheFile.delete(null);
    cacheFile.make_symbolic_link(sentinel.get_path() ?? "", null);
    setCatalogFetcherForTests(() => Promise.resolve(response), false, true);
    await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
    const [, contents] = sentinel.load_contents(null);
    assert(new TextDecoder().decode(contents) === "untouched", "Symlink cache file target changed");
    await checkConcurrentSave();
  } finally {
    for (const path of [
      `${temp}/linked-root/market-quotes`,
      `${temp}/target/sentinel`,
      `${temp}/market-quotes/provider-catalog-v1.json`,
      `${temp}/market-quotes`,
      `${temp}/linked-root`,
      `${temp}/target`,
    ]) {
      const fixture = Gio.File.new_for_path(path);
      if (fixture.query_exists(null)) {
        fixture.delete(null);
      }
    }
    GLib.rmdir(temp);
    if (originalCacheHome === null) {
      GLib.unsetenv("XDG_CACHE_HOME");
    } else {
      GLib.setenv("XDG_CACHE_HOME", originalCacheHome, true);
    }
  }
}

await checkPersistentCatalogIo();
