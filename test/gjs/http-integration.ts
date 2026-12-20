import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup";
import { destroy, getJSON, HTTPError, setSessionFactoryForTests } from "../../src/http.js";
import { field, MAX_RESPONSE_BYTES } from "../../src/validation.js";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function rejection(operation: Promise<unknown>): Promise<Error> {
  try {
    await operation;
  } catch (error: unknown) {
    if (error instanceof Error) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected request to reject");
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

const certificatePath = GLib.build_filenamev([
  GLib.get_current_dir(),
  "test/fixtures/http-test-only-cert.pem",
]);
const certificate = Gio.TlsCertificate.new_from_files(
  certificatePath,
  "test/fixtures/http-test-only-key.pem",
);
const database = Gio.TlsFileDatabase.new(certificatePath);
const server = new Soup.Server({ tls_certificate: certificate });
let requests = 0;
let redirectRequests = 0;
let heldResolve: (() => void) | undefined;
const held = new Promise<void>((resolve) => {
  heldResolve = resolve;
});
server.add_handler(null, (_server, message, path) => {
  requests += 1;
  if (path === "/held") {
    message.pause();
    heldResolve?.();
    return;
  }
  if (path === "/target") {
    redirectRequests += 1;
  }
  if (path === "/redirect") {
    message.set_status(302, null);
    message.get_response_headers().append("Location", "/target");
  } else if (path === "/missing") {
    message.set_status(404, null);
  } else if (path === "/retry" || path === "/bad-retry") {
    message.set_status(429, null);
    message.get_response_headers().append("Retry-After", path === "/retry" ? "7" : "invalid");
  } else if (path === "/large") {
    message.set_status(200, null);
    message.get_response_headers().set_content_length(MAX_RESPONSE_BYTES + 1);
  } else {
    message.set_status(200, null);
    message.set_response("application/json", Soup.MemoryUse.COPY, '{"price":123}');
  }
});
server.listen(
  new Gio.InetSocketAddress({ address: Gio.InetAddress.new_from_string("127.0.0.1"), port: 0 }),
  Soup.ServerListenOptions.HTTPS,
);
const [uri] = server.get_uris();
assert(uri !== undefined, "Server did not bind");
const port = uri.get_port();
const base = `https://127.0.0.1:${port}`;
const options = { cancellable: null, userAgent: "http-integration-test" };
setSessionFactoryForTests(
  (userAgent) => new Soup.Session({ tls_database: database, user_agent: userAgent }),
);

async function main(): Promise<void> {
  try {
    assert(field(await getJSON(`${base}/ok`, options), "price") === 123, "JSON response mismatch");
    const missing = await rejection(getJSON(`${base}/missing`, options));
    assert(missing instanceof HTTPError && missing.statusCode === 404, "Expected HTTP 404");
    const retry = await rejection(getJSON(`${base}/retry`, options));
    assert(
      retry instanceof HTTPError && retry.statusCode === 429 && retry.retryAfterMs === 7000,
      "Retry-After mismatch",
    );
    const badRetry = await rejection(getJSON(`${base}/bad-retry`, options));
    assert(
      badRetry instanceof HTTPError &&
        badRetry.statusCode === 429 &&
        badRetry.retryAfterMs === undefined,
      "Malformed Retry-After accepted",
    );
    const redirect = await rejection(getJSON(`${base}/redirect`, options));
    assert(redirect instanceof HTTPError && redirect.statusCode === 302, "Redirect accepted");
    assert(redirectRequests === 0, "Redirect target requested");
    const large = await rejection(getJSON(`${base}/large`, options));
    assert(large.message === "JSON response too large", "Oversized response accepted");
    const beforeInvalid = requests;
    const invalid = await rejection(getJSON(`http://127.0.0.1:${port}/invalid`, options));
    assert(
      invalid.message === "Invalid HTTPS endpoint" && requests === beforeInvalid,
      "HTTP endpoint accepted",
    );

    const cancellable = new Gio.Cancellable();
    let settlements = 0;
    const cancelledRequest = async (): Promise<unknown> => {
      try {
        await getJSON(`${base}/held`, { cancellable, userAgent: options.userAgent });
      } catch (error: unknown) {
        settlements += 1;
        return error;
      }
      throw new Error("Cancelled request succeeded");
    };
    const pending = cancelledRequest();
    await held;
    cancellable.cancel();
    const result = await Promise.race([
      pending,
      wait(1000).then(() => {
        throw new Error("Cancellation did not finish promptly");
      }),
    ]);
    assert(result instanceof Error, "Cancellation did not reject");
    destroy();
    await wait(100);
    assert(settlements === 1, "Request settled again after destroy");
    console.log("GJS_HTTP_INTEGRATION_OK");
  } finally {
    destroy();
    setSessionFactoryForTests(null);
    server.disconnect();
  }
}
await main();
