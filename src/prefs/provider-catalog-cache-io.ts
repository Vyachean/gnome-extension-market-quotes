import Gio from "gi://Gio";
import GLib from "gi://GLib";

const KIBIBYTE = 1024;
const MAX_CACHE_KIBIBYTES = 4;
const MAX_CACHE_BYTES = MAX_CACHE_KIBIBYTES * KIBIBYTE * KIBIBYTE;
const CACHE_CHUNK_BYTES = 16_384;
const GROUP_OR_OTHER_WRITE = 0o022;
const GROUP_OR_OTHER_ACCESS = 0o077;
const PRIVATE_DIRECTORY_MODE = 0o700;

/** Coalesce snapshots while ensuring changes during a write get drained. */
export function createCatalogSaver(writeSnapshot: () => Promise<void>): () => Promise<void> {
  let pending: Promise<void> | undefined;
  let dirty = false;
  function isDirty(): boolean {
    return dirty;
  }
  return () => {
    if (pending !== undefined) {
      dirty = true;
      return pending;
    }
    pending = (async () => {
      do {
        dirty = false;
        // oxlint-disable-next-line eslint/no-await-in-loop -- drain coalesced snapshots
        await writeSnapshot();
      } while (isDirty());
    })().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

function queryInfo(file: Gio.File): Gio.FileInfo {
  return file.query_info(
    "standard::type,standard::size,unix::uid,unix::mode",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    null,
  );
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)
  );
}

function currentUid(): number {
  return new Gio.Credentials().get_unix_user();
}

function isNotFoundForDirectory(directory: Gio.File): boolean {
  try {
    queryInfo(directory);
    return false;
  } catch (error: unknown) {
    return isNotFound(error);
  }
}

function safeDirectory(directory: Gio.File, owner: number, privateLeaf: boolean): boolean {
  try {
    const info = queryInfo(directory);
    const mode = info.get_attribute_uint32("unix::mode");
    return (
      info.get_file_type() === Gio.FileType.DIRECTORY &&
      (privateLeaf
        ? info.get_attribute_uint32("unix::uid") === owner &&
          // Unix permission fields are bit masks.
          // oxlint-disable-next-line eslint/no-bitwise -- checking POSIX mode bits
          (mode & GROUP_OR_OTHER_ACCESS) === 0
        : [0, owner].includes(info.get_attribute_uint32("unix::uid")) &&
          // oxlint-disable-next-line eslint/no-bitwise -- checking POSIX mode bits
          (mode & GROUP_OR_OTHER_WRITE) === 0)
    );
  } catch {
    return false;
  }
}

function cacheFile(): Gio.File | undefined {
  const root = GLib.getenv("XDG_CACHE_HOME") ?? GLib.get_user_cache_dir();
  if (!GLib.path_is_absolute(root) || root.includes("\0")) {
    return undefined;
  }
  const directory = Gio.File.new_for_path(GLib.build_filenamev([root, "market-quotes"]));
  const path = directory.get_path();
  return path === null || !path.startsWith(`${root}/`)
    ? undefined
    : directory.get_child("provider-catalog-v1.json");
}

function trustedRoot(root: Gio.File, rootPath: string, owner: number): boolean {
  try {
    if (queryInfo(root).get_attribute_uint32("unix::uid") !== owner) {
      return false;
    }
  } catch {
    return false;
  }
  let ancestor = Gio.File.new_for_path("/");
  for (const part of rootPath.split("/").filter(Boolean)) {
    ancestor = ancestor.get_child(part);
    if (!safeDirectory(ancestor, owner, false)) {
      return false;
    }
  }
  return true;
}

function ensurePrivateDirectory(directory: Gio.File, owner: number, create: boolean): boolean {
  try {
    const info = queryInfo(directory);
    const mode = info.get_attribute_uint32("unix::mode");
    return (
      info.get_file_type() === Gio.FileType.DIRECTORY &&
      info.get_attribute_uint32("unix::uid") === owner &&
      // oxlint-disable-next-line eslint/no-bitwise -- checking POSIX mode bits
      (mode & GROUP_OR_OTHER_ACCESS) === 0
    );
  } catch (error: unknown) {
    if (!isNotFound(error) || !create) {
      return false;
    }
  }
  const parent = directory.get_parent();
  const path = directory.get_path();
  if (
    parent === null ||
    path === null ||
    !safeDirectory(parent, owner, false) ||
    !isNotFoundForDirectory(directory)
  ) {
    return false;
  }
  try {
    GLib.mkdir_with_parents(path, PRIVATE_DIRECTORY_MODE);
  } catch {
    return false;
  }
  return safeDirectory(directory, owner, true);
}

function safeCacheFile(createDirectory = false): Gio.File | undefined {
  const file = cacheFile();
  if (file === undefined) {
    return undefined;
  }
  const directory = file.get_parent();
  const root = directory?.get_parent();
  if (directory === null || root === null || root === undefined) {
    return undefined;
  }
  const rootPath = root.get_path();
  if (rootPath === null || directory.get_path() !== `${rootPath}/market-quotes`) {
    return undefined;
  }
  const owner = currentUid();
  if (
    !trustedRoot(root, rootPath, owner) ||
    !ensurePrivateDirectory(directory, owner, createDirectory)
  ) {
    return undefined;
  }
  try {
    const info = queryInfo(file);
    if (
      info.get_file_type() !== Gio.FileType.REGULAR ||
      info.get_attribute_uint32("unix::uid") !== owner ||
      // oxlint-disable-next-line eslint/no-bitwise -- checking POSIX mode bits
      (info.get_attribute_uint32("unix::mode") & GROUP_OR_OTHER_ACCESS) !== 0
    ) {
      return undefined;
    }
  } catch (error: unknown) {
    if (!isNotFound(error)) {
      return undefined;
    }
  }
  if (!safeDirectory(directory, owner, true)) {
    return undefined;
  }
  return file;
}

function readChunk(stream: Gio.FileInputStream): Promise<GLib.Bytes> {
  return new Promise((resolve, reject) => {
    stream.read_bytes_async(CACHE_CHUNK_BYTES, GLib.PRIORITY_DEFAULT, null, (_source, result) => {
      try {
        resolve(stream.read_bytes_finish(result));
      } catch (error: unknown) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}

function closeStream(stream: Gio.FileInputStream): Promise<void> {
  return new Promise((resolve) => {
    stream.close_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
      try {
        stream.close_finish(result);
      } catch {
        // Closing a failed read is best effort.
      }
      resolve();
    });
  });
}

/** Read a bounded cache file through Gio async APIs; unsafe paths are cold misses. */
export async function readProviderCatalogCache(): Promise<Uint8Array | undefined> {
  try {
    const file = safeCacheFile();
    if (file === undefined) {
      return undefined;
    }
    const info = queryInfo(file);
    if (info.get_size() > MAX_CACHE_BYTES) {
      return undefined;
    }
    const stream = await new Promise<Gio.FileInputStream>((resolve, reject) => {
      file.read_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
        try {
          resolve(file.read_finish(result));
        } catch (error: unknown) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        // Gio streams permit one outstanding read; size is bounded by MAX_CACHE_BYTES.
        // oxlint-disable-next-line eslint/no-await-in-loop -- sequential bounded async I/O
        const chunk = await readChunk(stream);
        const bytes = chunk.get_data();
        if (bytes === null || bytes.length === 0) {
          break;
        }
        length += bytes.length;
        if (length > MAX_CACHE_BYTES) {
          return undefined;
        }
        chunks.push(bytes);
      }
    } finally {
      await closeStream(stream);
    }
    const result = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  } catch {
    return undefined;
  }
}

/** Replace a safe cache leaf atomically; failures leave the in-memory cache usable. */
export async function writeProviderCatalogCache(bytes: Uint8Array): Promise<void> {
  if (bytes.length > MAX_CACHE_BYTES) {
    return;
  }
  const file = safeCacheFile(true);
  if (file === undefined || safeCacheFile() === undefined) {
    return;
  }
  await new Promise<void>((resolve) => {
    file.replace_contents_async(
      bytes,
      null,
      false,
      // oxlint-disable-next-line eslint/no-bitwise -- Gio flags are a bit mask
      Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
      null,
      (_source, result) => {
        try {
          file.replace_contents_finish(result);
        } catch {
          // Disk cache failure must not invalidate a successful network result.
        }
        resolve();
      },
    );
  });
}
