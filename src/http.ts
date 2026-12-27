import Soup from "gi://Soup";
import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import { toError } from "./api-service-utils.js";
import { createDeadline } from "./request-deadline.js";
import { HTTPError } from "./http-error.js";
import { parseRetryAfter } from "./retry-policy.js";
import { RateLimiter } from "./rate-limiter.js";
import { closeStream, readJson } from "./response-stream.js";
import { MAX_RESPONSE_BYTES } from "./validation.js";

export { HTTPError, isErrTooManyRequests } from "./http-error.js";

const REQUEST_TIMEOUT_MS = 30_000;
const SOCKET_TIMEOUT_SECONDS = 30;
export const HOST_WINDOW_MS = 1000;
const HOST_REQUEST_LIMIT = 8;
const STATUS_OK = 200;
const MICROSECONDS_PER_MILLISECOND = 1000;

let sessionFactory: ((userAgent: string) => Soup.Session) | null = null;

export function setSessionFactoryForTests(
  factory: ((userAgent: string) => Soup.Session) | null,
): void {
  sessionFactory = factory;
}

export { getDefaultUserAgent } from "./user-agent.js";

function requestMessage(url: string, rateLimiter: RateLimiter): Soup.Message {
  const uri = GLib.Uri.parse(url, GLib.UriFlags.NONE);
  const host = uri.get_host();
  if (
    uri.get_scheme() !== "https" ||
    uri.get_userinfo() !== null ||
    host === null ||
    host.length === 0
  ) {
    throw new Error("Invalid HTTPS endpoint");
  }
  if (
    rateLimiter.rateLimit(
      host.toLowerCase(),
      GLib.get_monotonic_time() / MICROSECONDS_PER_MILLISECOND,
    )
  ) {
    throw new Error("Local request rate limit exceeded");
  }
  const message = Soup.Message.new("GET", url);
  message.set_flags(Soup.MessageFlags.NO_REDIRECT);
  message.get_request_headers().append("Accept", "application/json");
  return message;
}

function openStream(
  active: Soup.Session,
  message: Soup.Message,
  cancellable: Gio.Cancellable,
): Promise<Gio.InputStream> {
  return new Promise((resolve, reject) => {
    active.send_async(message, GLib.PRIORITY_DEFAULT, cancellable, (_source, result) => {
      try {
        resolve(active.send_finish(result));
      } catch (error: unknown) {
        reject(toError(error));
      }
    });
  });
}

interface RequestOptions {
  readonly userAgent: string;
  readonly cancellable: Gio.Cancellable | null;
}

export interface HttpTransport {
  readonly getJSON: typeof getJSON;
  readonly refreshTransport: () => void;
  readonly destroy: () => void;
}

/** Construct connection pools and host budgets for one enable generation. */
export function createTransport(): HttpTransport {
  const rateLimiter = new RateLimiter(HOST_WINDOW_MS, HOST_REQUEST_LIMIT);
  let session: Soup.Session | null = null;
  let retired = false;
  function abortSession(): void {
    const active = session;
    session = null;
    active?.abort();
  }
  function retire(): void {
    retired = true;
    abortSession();
    rateLimiter.clear();
  }
  async function fetchJSON(
    url: string,
    { userAgent, cancellable }: RequestOptions,
  ): Promise<unknown> {
    if (retired) {
      throw new Error("HTTP transport is retired");
    }
    const message = requestMessage(url, rateLimiter);
    session ??=
      sessionFactory === null
        ? new Soup.Session({ timeout: SOCKET_TIMEOUT_SECONDS, user_agent: userAgent })
        : sessionFactory(userAgent);
    const active = session;
    const deadline = createDeadline(cancellable, REQUEST_TIMEOUT_MS);
    let stream: Gio.InputStream | undefined;
    try {
      stream = await openStream(active, message, deadline.cancellable);
      const status = message.status_code;
      if (status !== STATUS_OK) {
        const retryAfter = parseRetryAfter(
          message.get_response_headers().get_one("Retry-After"),
          Date.now(),
        );
        throw new HTTPError("Unexpected HTTP status", status, retryAfter);
      }
      if (message.get_response_headers().get_content_length() > MAX_RESPONSE_BYTES) {
        throw new HTTPError("JSON response too large", status);
      }
      return await readJson(stream, deadline.cancellable);
    } catch (error: unknown) {
      if (deadline.expired()) {
        throw new Error("Network request timed out", { cause: error });
      }
      throw toError(error);
    } finally {
      deadline.dispose();
      if (stream !== undefined) {
        closeStream(stream);
      }
    }
  }
  return { destroy: retire, getJSON: fetchJSON, refreshTransport: abortSession };
}

// Standalone transport supports the existing deterministic HTTP tests. Runtime callers
// Always construct an enable-owned transport through createTransport().
let testTransport: HttpTransport | undefined;
export function getJSON(url: string, options: RequestOptions): Promise<unknown> {
  testTransport ??= createTransport();
  return testTransport.getJSON(url, options);
}
export function destroy(): void {
  testTransport?.destroy();
  testTransport = undefined;
}
export function refreshTransport(): void {
  testTransport?.refreshTransport();
}
