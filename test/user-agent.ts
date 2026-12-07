import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getDefaultUserAgent } from "../src/user-agent.js";

await describe("HTTP metadata validation", async () => {
  await it("accepts bounded version tokens", () => {
    assert.match(getDefaultUserAgent({ version: 1 }, "51.1"), /market-quotes\/1\/Gnome51\.1/u);
  });

  await it("rejects malformed versions and header injection", () => {
    for (const version of ["1\r\nInjected: true", "a".repeat(65), Infinity, Number.NaN, {}, -1]) {
      assert.match(
        getDefaultUserAgent({ version }, "51\nInvalid"),
        /market-quotes\/unknown\/Gnomeunknown/u,
      );
    }
  });

  await it("never invokes metadata accessors", () => {
    const metadata = {
      get version(): string {
        throw new Error("Unexpected accessor invocation");
      },
    };
    assert.match(getDefaultUserAgent(metadata, "51"), /market-quotes\/unknown\/Gnome51/u);
  });
});
