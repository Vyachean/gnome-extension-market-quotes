import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type Soup from "gi://Soup";
import type { PopupQuoteState } from "../../src/market-indicator-popup.js";

/*
 * Test-only deterministic HTTPS transport. It answers Coinbase exchange-rate URLs from a fixed
 * table and fails closed for anything else, so no public network is used. It is installed through
 * the module's existing setSessionFactoryForTests seam; the production PollLoop, history and
 * indicators run unchanged on top of it.
 */

export interface FixtureRequest {
  readonly url: string;
  readonly monotonicMs: number;
}

export interface FixtureTransport {
  readonly requests: readonly FixtureRequest[];
  readonly uninstall: () => void;
}

/** The subset of http.js used by the fixture; validated on import, never trusted as a type. */
export interface HttpSeam {
  readonly destroy: () => void;
  readonly setSessionFactoryForTests: (
    factory: ((userAgent: string) => Soup.Session) | null,
  ) => void;
}

export interface PopupRenderSeam {
  readonly renderQuotePopup: (state: PopupQuoteState) => void;
}

function isPopupRenderSeam(value: unknown): value is PopupRenderSeam {
  return (
    typeof value === "object" &&
    value !== null &&
    "renderQuotePopup" in value &&
    typeof value.renderQuotePopup === "function"
  );
}

const COINBASE_PREFIX = "https://api.coinbase.com/v2/exchange-rates?";
const CURRENCY_PATTERN = /[?&]currency=(?<currency>[A-Z]{3})(?:&|$)/u;

/** Fixed rates for the owner rows (BTC/USD, USD/GEL) and the native check pairs. */
const RATES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  BTC: { GEL: "165000.25", USD: "61234.5" },
  ETH: { USD: "3123.5" },
  USD: { EUR: "0.9123", GEL: "2.71828" },
};

interface FixtureResponse {
  readonly body: string;
  readonly status: number;
}

export function fixtureResponse(url: string): FixtureResponse {
  const currency = CURRENCY_PATTERN.exec(url)?.groups?.["currency"];
  const rates = currency === undefined ? undefined : RATES[currency];
  if (!url.startsWith(COINBASE_PREFIX) || currency === undefined || rates === undefined) {
    return { body: "", status: 404 };
  }
  return { body: JSON.stringify({ data: { currency, rates } }), status: 200 };
}

function isPendingResponse(value: unknown): value is FixtureResponse & { cancelled: boolean } {
  return (
    typeof value === "object" &&
    value !== null &&
    "body" in value &&
    typeof value.body === "string" &&
    "status" in value &&
    typeof value.status === "number" &&
    "cancelled" in value &&
    typeof value.cancelled === "boolean"
  );
}

function fixtureSession(requests: FixtureRequest[]): unknown {
  return {
    abort: (): void => {
      // No sockets exist; in-flight fixture responses observe cancellation in send_finish.
    },
    send_async: (
      message: Soup.Message,
      _priority: number,
      cancellable: Gio.Cancellable | null,
      callback: (source: unknown, result: unknown) => void,
    ): void => {
      const url = message.get_uri().to_string();
      requests.push({ monotonicMs: GLib.get_monotonic_time() / 1000, url });
      const response = fixtureResponse(url);
      // A client Message has no status setter and its status_code is read-only.
      // The fixture shadows that property on this test-only message, so getJSON reads the status.
      Object.defineProperty(message, "status_code", {
        configurable: true,
        enumerable: true,
        value: response.status,
      });
      callback(null, {
        body: response.body,
        cancelled: cancellable?.is_cancelled() === true,
        status: response.status,
      });
    },
    send_finish: (result: unknown): Gio.InputStream => {
      if (!isPendingResponse(result) || result.cancelled) {
        throw new Error("Fixture request cancelled");
      }
      const bytes = GLib.Bytes.new(new TextEncoder().encode(result.body));
      return Gio.MemoryInputStream.new_from_bytes(bytes);
    },
  };
}

/** Only send_async, send_finish and abort are used by getJSON; the rest of Soup.Session is not. */
function isSoupSession(value: unknown): value is Soup.Session {
  return (
    typeof value === "object" &&
    value !== null &&
    "abort" in value &&
    typeof value.abort === "function" &&
    "send_async" in value &&
    typeof value.send_async === "function" &&
    "send_finish" in value &&
    typeof value.send_finish === "function"
  );
}

/** Installs the fixture on an already-loaded http.js module instance; uninstall restores real sessions. */
export function installFixtureTransport(seam: HttpSeam): FixtureTransport {
  const requests: FixtureRequest[] = [];
  const session = fixtureSession(requests);
  if (!isSoupSession(session)) {
    throw new Error("Fixture session lacks the Soup methods used by getJSON");
  }
  // Drop any session created before the fixture so the next request uses the fixture factory.
  seam.destroy();
  seam.setSessionFactoryForTests((_userAgent: string): Soup.Session => session);
  return {
    requests,
    uninstall: () => {
      seam.setSessionFactoryForTests(null);
      seam.destroy();
    },
  };
}

function isHttpSeam(value: unknown): value is HttpSeam {
  return (
    typeof value === "object" &&
    value !== null &&
    "destroy" in value &&
    typeof value.destroy === "function" &&
    "setSessionFactoryForTests" in value &&
    typeof value.setSessionFactoryForTests === "function"
  );
}

/** Loads the installed extension's own http.js module (same module graph as the PollLoop). */
export async function loadInstalledHttpSeam(extensionPath: string): Promise<HttpSeam> {
  const namespace: unknown = await import(`file://${extensionPath}/http.js`);
  if (!isHttpSeam(namespace)) {
    throw new Error("Installed http.js does not expose the test session seam");
  }
  return namespace;
}

/** Loads the installed extension's renderer so native test updates share its row ownership. */
export async function loadInstalledPopupRenderer(extensionPath: string): Promise<PopupRenderSeam> {
  const namespace: unknown = await import(`file://${extensionPath}/market-indicator-popup.js`);
  if (!isPopupRenderSeam(namespace)) {
    throw new Error("Installed popup renderer is unavailable");
  }
  return namespace;
}
