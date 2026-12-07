import Soup from "gi://Soup";
import type Gio from "gi://Gio";
import Glib from "gi://GLib";
import { MAX_RESPONSE_BYTES, parseJson } from "./validation.js";

const STATUS_TOO_MANY_REQUESTS = 429;

export class HTTPError extends Error {
  public constructor(
    public override message: string,
    public soupMessage: Soup.Message,
  ) {
    super(message);
    this.soupMessage = soupMessage;
  }

  public format(sep = " "): string {
    return [
      `message=${this.message}`,
      `status_code=${this.soupMessage.status_code}`,
      `reason_phrase=${this.soupMessage.reason_phrase}`,
      `method=${this.soupMessage.method}`,
      `uri=${this.soupMessage.uri.to_string()}`,
    ].join(sep);
  }

  public override toString(): string {
    return this.format();
  }
}

export function isErrTooManyRequests(error: unknown): error is HTTPError {
  return error instanceof HTTPError && error.soupMessage.status_code === STATUS_TOO_MANY_REQUESTS;
}

export function getDefaultUserAgent(metadata: unknown, gnomeVersion: string): string {
  const version =
    typeof metadata === "object" && metadata !== null && "version" in metadata
      ? metadata.version
      : undefined;
  const release =
    typeof version === "number" || typeof version === "string" ? String(version) : "unknown";
  return `gnome-shell-bitcoin-markets/${release}/Gnome${gnomeVersion} (https://github.com/Vyachean/gnome-shell-bitcoin-markets)`;
}

interface Request {
  date: Date;
  uri: Glib.Uri;
}

class RateLimiter {
  private requestLog: Request[] = [];

  public constructor(
    private readonly periodMillis: number,
    private readonly maxRequests: number,
  ) {}

  public getRequestsInPeriod(now: Date): Request[] {
    const cutoff = new Date(now.getTime() - this.periodMillis);
    return this.requestLog.filter((r) => r.date > cutoff);
  }

  public rateLimit(uri: Glib.Uri): boolean {
    const now = new Date();
    this.requestLog = this.getRequestsInPeriod(now);
    const host = uri.get_host();
    if (!host) {
      throw new Error(`no host in uri ${uri.to_string()}`);
    }
    const hostRequests = this.requestLog.filter((r) => r.uri.get_host() === host);
    if (hostRequests.length >= this.maxRequests) {
      return true;
    }
    this.requestLog.push({ date: now, uri });
    return false;
  }

  public clear(): void {
    this.requestLog = [];
  }
}

const rateLimiter = new RateLimiter(1000, 8);

let session: Soup.Session | null = null;

export function destroySession(): void {
  if (session) {
    session.abort();
    session = null;
  }
}

export function destroy(): void {
  destroySession();
  rateLimiter.clear();
}

export async function getJSON(
  url: string,
  { userAgent, cancellable }: { userAgent: string; cancellable: Gio.Cancellable | null },
): Promise<unknown> {
  const uri = Glib.Uri.parse(url, Glib.UriFlags.NONE);
  if (uri.get_scheme() !== "https" || uri.get_userinfo() !== null) {
    throw new Error("Invalid HTTPS endpoint");
  }
  if (rateLimiter.rateLimit(uri)) {
    throw new Error(`rate limit exceeded for ${url}`);
  }

  if (!session) {
    session = new Soup.Session({
      timeout: 30,
      user_agent: userAgent,
    });
  }

  const message = Soup.Message.new("GET", url);
  if (message === null) {
    throw new Error("Invalid request URL");
  }
  message.set_flags(message.get_flags() | Soup.MessageFlags.NO_REDIRECT);
  message.get_request_headers().append("Accept", "application/json");
  const activeSession = session;
  const stream = await new Promise<Gio.InputStream>((resolve, reject) => {
    activeSession.send_async(message, Glib.PRIORITY_DEFAULT, cancellable, (_source, result) => {
      try {
        resolve(activeSession.send_finish(result));
      } catch (error: unknown) {
        reject(error);
      }
    });
  });
  try {
    if (message.status_code !== Soup.Status.OK) {
      throw new HTTPError("unexpected status", message);
    }
    const declaredLength = message.get_response_headers().get_content_length();
    if (declaredLength > MAX_RESPONSE_BYTES) {
      throw new HTTPError("response too large", message);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const chunk = await new Promise<Glib.Bytes>((resolve, reject) => {
        stream.read_bytes_async(16_384, Glib.PRIORITY_DEFAULT, cancellable, (_source, result) => {
          try {
            resolve(stream.read_bytes_finish(result));
          } catch (error: unknown) {
            reject(error);
          }
        });
      });
      const bytes = chunk.get_data();
      if (bytes === null || bytes.length === 0) {
        break;
      }
      size += bytes.length;
      if (size > MAX_RESPONSE_BYTES) {
        throw new HTTPError("response too large", message);
      }
      chunks.push(bytes);
    }
    const data = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
    try {
      return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(data));
    } catch {
      throw new HTTPError("json parse error", message);
    }
  } finally {
    stream.close_async(Glib.PRIORITY_DEFAULT, null, (_source, result) => {
      try {
        stream.close_finish(result);
      } catch {
        // The connection is already unusable; no UI update is needed.
      }
    });
  }
}
