import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import { toError } from "./api-service-utils.js";
import { MAX_RESPONSE_BYTES, parseJson } from "./validation.js";

const CHUNK_BYTES = 16_384;

function readChunk(stream: Gio.InputStream, cancellable: Gio.Cancellable): Promise<GLib.Bytes> {
  return new Promise((resolve, reject) => {
    stream.read_bytes_async(CHUNK_BYTES, GLib.PRIORITY_DEFAULT, cancellable, (_source, result) => {
      try {
        resolve(stream.read_bytes_finish(result));
      } catch (error: unknown) {
        reject(toError(error));
      }
    });
  });
}

/** Read sequentially: a Gio.InputStream permits only one pending read. */
export async function readJson(
  stream: Gio.InputStream,
  cancellable: Gio.Cancellable,
): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential reads are required by Gio.InputStream
    const chunk = await readChunk(stream, cancellable);
    const bytes = chunk.get_data();
    if (bytes === null || bytes.length === 0) {
      break;
    }
    size += bytes.length;
    if (size > MAX_RESPONSE_BYTES) {
      throw new Error("JSON response too large");
    }
    chunks.push(bytes);
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const bytes of chunks) {
    data.set(bytes, offset);
    offset += bytes.length;
  }
  try {
    return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    throw new Error("JSON parse error");
  }
}

export function closeStream(stream: Gio.InputStream): void {
  stream.close_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
    try {
      stream.close_finish(result);
    } catch {
      // A failed or cancelled connection is already unusable.
    }
  });
}
