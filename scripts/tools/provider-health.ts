import { setTimeout as delay } from "node:timers/promises";
import { getProvider, Providers, type BaseProvider } from "../../src/providers/index.js";
import { MAX_RESPONSE_BYTES, parseJson } from "../../src/validation.js";

interface Probe {
  readonly key: string;
  readonly provider: BaseProvider.Api;
  readonly ticker: BaseProvider.Ticker;
}

function probes(): Probe[] {
  const defaults = Object.entries(Providers)
    .filter(([, provider]) => !provider.retired)
    .map(([key, provider]) => ({ key, provider, ticker: provider.getDefaultTicker() }));
  const coinbase = getProvider("coinbase");
  return [
    ...defaults,
    { key: "coinbase", provider: coinbase, ticker: { base: "USD", quote: "GEL" } },
    { key: "coinbase", provider: coinbase, ticker: { base: "BTC", quote: "GEL" } },
    { key: "coinbase", provider: coinbase, ticker: { base: "ETH", quote: "GEL" } },
    { key: "coinbase", provider: coinbase, ticker: { base: "ETH", quote: "USD" } },
  ];
}

async function readBounded(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_RESPONSE_BYTES || response.body === null) {
    throw new Error("Response too large or empty");
  }
  const reader = response.body.getReader();
  let total = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  try {
    for (;;) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- only one pending stream read
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      const bytes: unknown = chunk.value;
      if (!(bytes instanceof Uint8Array)) {
        throw new TypeError("Invalid response chunk");
      }
      total += bytes.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        throw new Error("Response too large");
      }
      text += decoder.decode(bytes, { stream: true });
    }
    text += decoder.decode();
    return parseJson(text);
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

async function main(): Promise<void> {
  let failures = 0;
  const tested = new Set<string>();
  console.log("## Public provider probes");
  console.log("");
  console.log(
    "Default pairs plus BTC/ETH/GEL; runner location, credentials and rate limits may affect results.",
  );
  for (const [key, provider] of Object.entries(Providers)) {
    if (provider.retired) {
      console.log(`- UNSUPPORTED: ${key}`);
    }
  }
  console.log("- NOTE: HitBTC v3 uses explicit USDT, not legacy USD ticker labels.");
  console.log("");
  for (const { key, provider, ticker } of probes()) {
    const label = `${key} (${ticker.base}/${ticker.quote})`;
    try {
      const url = new URL(provider.getUrl(ticker));
      if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
        throw new Error("Invalid HTTPS endpoint");
      }
      const identity = JSON.stringify([url.href, ticker.base, ticker.quote]);
      if (tested.has(identity)) {
        continue;
      }
      tested.add(identity);
      // oxlint-disable-next-line eslint/no-await-in-loop -- intentionally probe providers sequentially
      const response = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": "gnome-shell-bitcoin-markets-provider-health",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- dispose failed response before next probe
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- complete each probe before the next request
      const payload = await readBounded(response);
      provider.parseData(payload, ticker);
      console.log(`- PASS: ${label}`);
    } catch (error: unknown) {
      failures += 1;
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
      console.log(`- FAIL: ${label} — ${reason.replaceAll(/[\r\n]/gu, " ").slice(0, 200)}`);
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- pace public API requests
    await delay(500);
  }
  console.log("");
  console.log(`${failures} failed probe(s).`);
  if (failures > 0) {
    process.exitCode = 1;
  }
}

await main();
