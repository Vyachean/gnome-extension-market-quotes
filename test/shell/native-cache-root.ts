import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { assert } from "./assert.js";

export function createNativeCacheRoot(): string {
  const cacheRoot = GLib.build_filenamev([
    GLib.get_home_dir(),
    `market-quotes-native-${GLib.uuid_string_random()}`,
  ]);
  assert(GLib.mkdir(cacheRoot, 0o700) === 0, "Could not create native fixture cache root");
  assert(
    GLib.file_set_contents(
      GLib.build_filenamev([cacheRoot, ".market-quotes-native-fixture"]),
      "market-quotes-shell-smoke",
    ),
    "Could not mark native fixture cache root",
  );
  const info = Gio.File.new_for_path(cacheRoot).query_info(
    "standard::type,unix::uid,unix::mode",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    null,
  );
  assert(
    info.get_file_type() === Gio.FileType.DIRECTORY &&
      info.get_attribute_uint32("unix::uid") === new Gio.Credentials().get_unix_user() &&
      info.get_attribute_uint32("unix::mode") % 0o1000 === 0o700,
    "Native fixture cache root is not a private owned directory",
  );
  assert(
    GLib.setenv("XDG_CACHE_HOME", cacheRoot, true),
    "Could not select native fixture cache root",
  );
  return cacheRoot;
}

export function cleanupNativeCache(cacheRoot: string): void {
  const root = Gio.File.new_for_path(cacheRoot);
  const info = root.query_info(
    "standard::type,unix::uid",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    null,
  );
  if (
    info.get_file_type() !== Gio.FileType.DIRECTORY ||
    info.get_attribute_uint32("unix::uid") !== new Gio.Credentials().get_unix_user()
  ) {
    return;
  }
  const marker = root.get_child(".market-quotes-native-fixture");
  if (!marker.query_exists(null)) {
    return;
  }
  const directory = root.get_child("market-quotes");
  if (directory.query_exists(null)) {
    const enumerator = directory.enumerate_children(
      "standard::name,standard::type,unix::uid",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      null,
    );
    for (;;) {
      const entry = enumerator.next_file(null);
      if (entry === null) {
        break;
      }
      print(
        `MARKET_QUOTES_NATIVE_CACHE_LEFTOVER ${JSON.stringify({
          name: entry.get_name(),
          type: entry.get_file_type(),
          uid: entry.get_attribute_uint32("unix::uid"),
        })}`,
      );
    }
    enumerator.close(null);
  }
  print(`MARKET_QUOTES_NATIVE_CACHE_ROOT ${cacheRoot}`);
}

export function restoreCacheEnvironment(previousCache: string | null): void {
  if (previousCache === null) {
    GLib.unsetenv("XDG_CACHE_HOME");
  } else {
    GLib.setenv("XDG_CACHE_HOME", previousCache, true);
  }
}
