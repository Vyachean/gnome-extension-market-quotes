import * as HTTP from "../../src/http.js";
import { installFixtureTransport } from "../shell/fixture-transport.js";
import { assert } from "./cadence-regression-support.js";

/*
 * Validates the test-only transport used by the native Shell lifecycle check. It runs through the
 * real getJSON and Soup message path, so the fixture's status, body and cancellation behaviour
 * match what PollLoop receives. No network is used.
 */

const OPTIONS = { cancellable: null, userAgent: "fixture-transport-check" };
const COINBASE = "https://api.coinbase.com/v2/exchange-rates?currency=";

export async function checkFixtureTransport(): Promise<void> {
  const fixture = installFixtureTransport(HTTP);
  try {
    const data = await HTTP.getJSON(`${COINBASE}BTC`, OPTIONS);
    assert(
      JSON.stringify(data) ===
        JSON.stringify({ data: { currency: "BTC", rates: { GEL: "165000.25", USD: "61234.5" } } }),
      "Fixture quote did not match the table",
    );
    let status = 0;
    try {
      await HTTP.getJSON(`${COINBASE}ZZZ`, OPTIONS);
    } catch (error: unknown) {
      status = error instanceof HTTP.HTTPError ? error.statusCode : -1;
    }
    assert(status === 404, `Unknown currency was not rejected as HTTP 404 (got ${status})`);
    assert(fixture.requests.length === 2, "Fixture did not serve both requests");
    print(
      `GJS_FIXTURE_TRANSPORT_OK ${JSON.stringify({
        fixtureRequests: fixture.requests.length,
        unknownStatus: status,
      })}`,
    );
  } finally {
    fixture.uninstall();
  }
}
