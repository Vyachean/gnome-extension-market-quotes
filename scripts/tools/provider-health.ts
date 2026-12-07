import { Providers } from "../../src/providers/index.js";

async function main(): Promise<void> {
  let failures = 0;
  const tested = new Set<string>();
  console.log("## Public provider probes");
  console.log("");
  console.log(
    "Default trading pairs only; runner location, API authentication and rate limits may affect results.",
  );
  console.log("");
  for (const [key, provider] of Object.entries(Providers)) {
    try {
      const ticker = provider.getDefaultTicker();
      const url = new URL(provider.getUrl(ticker));
      if (url.protocol !== "https:") {
        throw new Error("Non-HTTPS endpoint");
      }
      const identity = JSON.stringify([url.href, ticker.base, ticker.quote]);
      if (tested.has(identity)) {
        continue;
      }
      tested.add(identity);
      const response = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": "gnome-shell-bitcoin-markets-provider-health",
        },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const price = provider.parseData(await response.json(), ticker);
      if (!Number.isFinite(price) || price <= 0) {
        throw new Error("Invalid price");
      }
      console.log(`- PASS: ${key} (${ticker.base}/${ticker.quote})`);
    } catch (error: unknown) {
      failures++;
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
      // Keep each result on one line; never log arbitrary response bodies.
      console.log(`- FAIL: ${key} — ${reason.replaceAll(/[\r\n]/g, " ").slice(0, 200)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.log("");
  console.log(`${failures} failed probe(s).`);
  if (failures > 0) {
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
