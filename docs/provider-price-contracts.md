# Provider price contract audit

Reviewed 2026-12-18 against the official references linked below. “Receipt
time” is when this extension accepted a response; it is not the provider's
source timestamp. Existing quote-age indicators use receipt time and preserve
the last accepted quote when refreshes fail. CoinGecko filters its per-row
stale/anomaly flags. Provider timestamps described below are metadata only:
the extension does not consume or validate them when accepting a price.
Receipt-age staleness remains the extension's freshness signal.

The extension intentionally continues to use each provider's current public
endpoint and existing provider key. A well-formed response can still represent
a thin, delayed, manipulated, or otherwise incorrect market price.

## Request pacing evidence

These references document endpoint weights or broad limits, not a guaranteed
per-client refresh cadence. The extension keeps a conservative per-provider
minimum interval and shared single-flight scheduler; it does not derive a
higher request rate from published ceilings. Unknown or tier/IP-dependent
limits remain unspecified here rather than being converted into invented
quotas. User intervals can only slow polling, and a 429 or `Retry-After`
continues to impose the runtime cooldown.

| Provider | Published request evidence for the configured endpoint | Pacing decision |
| --- | --- | --- |
| Frankfurter | [API documentation](https://frankfurter.dev/) provides daily official-source reference rates, with no per-client polling quota stated for the compact rates endpoint. Values are blended reference data and may be revised during the day. | Keep the configured 1-hour minimum; no live-price claim or quota-derived acceleration. |
| Binance Spot | [Symbol price ticker](https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/market) single-symbol request weight is **2**; IP request-weight limits are dynamic and advertised in response headers. | Keep the configured 15-second provider minimum; no quota-derived acceleration. |
| Bitso | [General concepts](https://docs.bitso.com/bitso-api/docs/general-concepts) documents a public per-IP limit of **60 requests/minute**. | Keep the configured 10-second minimum; no quota-derived acceleration. |
| KuCoin | [Level 1 ticker](https://www.kucoin.com/docs-new/rest/spot-trading/market-data/get-ticker) public request weight is **2**; quota is pooled and tier-dependent. | Keep the configured 15-second provider minimum. |
| MEXC Spot | [Symbol price ticker](https://www.mexc.com/api-docs/spot-v3/market-data-endpoints/symbol-price-ticker) lists IP request weight **10** for `/api/v3/ticker/price`. | Keep the configured 10-second minimum. Other official tables may differ; retain this conservative minimum and do not infer a higher cadence. |
| Other active adapters | Reviewed references describe limits that vary by endpoint, IP, tier, or do not state a stable numeric quota. | Keep the configured provider minimum (10, 15, or 60 seconds); do not infer a numeric quota. |

The interval is a delay between completed requests for one provider loop, so
multiple distinct URLs are serialized and share that delay. The existing HTTP
host rolling budget remains an additional limit. See the official provider
links in the active adapter table for current contract details; published
limits can change independently of this audit.

## Active adapters

| Key / endpoint | Accepted price and identity evidence | Source time / status, access and limits |
| --- | --- | --- |
| Binance — [`GET /api/v3/ticker/price`](https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/market) | Last traded price (`price`); response `symbol` must match the requested concatenated uppercase spot symbol. Spot only. | No source timestamp or market state in the response. Public; single-symbol endpoint weight is 2. |
| Bitfinex — [`GET /v2/ticker/{symbol}`](https://docs.bitfinex.com/docs/tickers) | Last price, the seventh element of the documented ticker array; response does not echo the symbol. Legacy aliases DASH→DSH, IOTA→IOT, QTUM→QTM, DATA→DAT and QASH→QSH are applied after uppercasing. | No source timestamp or status in the response. Public; use the official rate-limit documentation linked by Bitfinex, as quotas can vary by endpoint/IP. |
| BitPay — [`GET /api/rates/{base}`](https://developer.bitpay.com/reference/retrieve-all-the-rates-for-a-given-cryptocurrency) | Conversion rate for one unit of path base; select matching uppercase quote `code`. Not an exchange trade or executable market price; response has no base identity field. | No per-row source timestamp/status. Public, no credentials; rate limits are not specified on the endpoint reference. |
| Bitso — [`GET /v3/ticker?book=BASE_QUOTE`](https://docs.bitso.com/bitso-api/docs/ticker) | Last trade (`last`); require `success=true` and matching `payload.book`. | No source timestamp or trading status in response. Public; general concepts document a per-IP limit of 60 requests/minute. |
| Bitstamp — [`GET /api/v2/ticker/{market}`](https://www.bitstamp.net/api/#tag/Market-info/operation/GetTradingPairInfo) | Last trade (`last`); endpoint path specifies the requested pair, response does not echo pair identity. | `timestamp` is source metadata in Unix seconds and is not consumed by the extension. Public; current quota is governed by the linked API documentation. |
| BTC Markets — [`GET /v3/markets/{marketId}/ticker`](https://docs.btcmarkets.net/) | Last trade (`lastPrice`); require echoed `marketId` to match requested pair. | Response has no source timestamp/status. Public market data; per-endpoint limits are documented by BTC Markets and can change. |
| Buda — [`GET /api/v2/markets/{market}/ticker`](https://api.buda.com/en/) | Last trade (`last_price[0]`); require matching `market_id` and quote denomination (`last_price[1]`). | No source timestamp/status in accepted fields. Public; no fixed ticker quota was located in the reviewed reference. |
| CEX.IO — [`GET /api/ticker/{base}/{quote}`](https://docs.cex.io/) | Last trade (`last`); require `pair` to match the requested uppercase `BASE:QUOTE`; reject a non-empty `error`. | No source timestamp/status. Public; endpoint rate limit is not clearly specified in the reviewed reference. |
| Coinbase — [`GET /v2/exchange-rates?currency={base}`](https://docs.cdp.coinbase.com/coinbase-app/track-apis/exchange-rates) | Base-conditioned conversion rate; require echoed `data.currency`, select quote key in `data.rates`. This is a conversion rate, not an exchange trade. | No source timestamp/status. Public without credentials; subject to Coinbase API rate limits. |
| Frankfurter — [`GET /v2/rates?base={base}`](https://frankfurter.dev/) | Base-conditioned daily official-source reference rate; require exact requested base, unique quote, positive finite JSON number and valid row date. Quote suggestions use matching rows from the same validated response. Supported metals may be present. | Source date is shown separately from receipt time. Daily blended values can be revised during the day; these are not live trade prices. Public endpoint; configured minimum interval is 1 hour. |
| CoinGecko — [`GET /api/v3/coins/{id}/tickers`](https://docs.coingecko.com/reference/coins-id-tickers) | `last` from the first matching row with exact `coin_id`, uppercase `target`, `is_stale=false` and `is_anomaly=false`. It is one exchange/DEX ticker selected by response order, **not an aggregate price**; the source venue may change between refreshes. No credentials are sent; keyless access is not guaranteed by current Demo documentation. | `timestamp` is available on ticker rows but is not currently age-checked; stale and anomalous flags are checked. Public endpoint pagination may limit returned rows; current documented API limits depend on plan/authentication. |
| Gate — [`GET /api/v4/spot/tickers`](https://www.gate.com/docs/developers/apiv4/en/#retrieve-tickers) | Last trade (`last`); require `currency_pair` to match requested uppercase `BASE_QUOTE`. Spot endpoint. | No source timestamp/status on ticker row. Public; documented request limits are shared and endpoint-specific. |
| HitBTC — [`GET /api/3/public/ticker/{symbol}`](https://api.hitbtc.com/#get-ticker-by-symbol) | Last trade (`last`) for the requested symbol encoded in the path. This single-symbol response does not echo its symbol; identity is therefore only established by the request/endpoint. Spot ticker; no derivatives substitution. | `timestamp` is ISO 8601 UTC, documented as last ticker update/refresh, not trade time; it is not consumed by the extension. Public, no API key. |
| HTX (legacy key `huobi`) — [`GET /market/detail/merged`](https://huobiapi.github.io/docs/spot/v1/en/#get-latest-aggregated-ticker) | Last price (`tick.close`); require `status=ok` and channel `ch` to match requested lowercase symbol. | Response `ts` is generation time in integer milliseconds, not trade time; it is not consumed by the extension. Public; observe response rate headers as advised by docs. `huobi` remains an alias for `htx`. |
| Kraken — [`GET /0/public/Ticker`](https://docs.kraken.com/api/docs/rest-api/get-ticker-information/) | Most recent trade (`result[pair].c[0]`); select by requested native pair key. | No source timestamp/status in ticker response. Public; Kraken's public call counter is dynamic and pair/tier dependent. |
| KuCoin — [`GET /api/v1/market/orderbook/level1`](https://www.kucoin.com/docs-new/rest/spot-trading/market-data/get-ticker) | Last traded price (`data.price`); `bestAsk` and `bestBid` are separate fields. Request symbol is uppercase `BASE-QUOTE`; require success response code. | Response includes `data.time`, shown by the official reference as a 13-digit millisecond timestamp; the extension does not consume it, and the reference does not define it as trade time. Public; documented endpoint weight is 2 (weight limits are pool-specific). |
| MEXC — [`GET /api/v3/ticker/price`](https://www.mexc.com/api-docs/spot-v3/market-data-endpoints/symbol-price-ticker) | Last price (`price`); require echoed `symbol` to match requested concatenated uppercase spot symbol. | No source timestamp/status. Public; the linked official page lists IP request weight 10. |
| Paymium — [`GET /api/v1/data/{quote}/ticker`](https://github.com/Paymium/api-documentation#ticker) | `price`; request path identifies quote, while response has no pair identity. Adapter only supports BTC base. | No source timestamp/status. Public; a complete supported-quote list and stable quota were not found in the reviewed reference. |
| Poloniex — [`GET /markets/ticker24h`](https://api-docs.poloniex.com/spot/api/public/market-data#ticker) | 24-hour ticker `close`; require row `symbol` to match requested `BASE_QUOTE`. The official contract calls it the price at the end of the 24-hour interval, not a guaranteed last execution at receipt time. | `closeTime` is interval end; `ts` is when the record was pushed (integer milliseconds), not trade time. These fields describe different events and neither is consumed by the extension. Public reference data; current endpoint limits are described in Poloniex's API rate-limit documentation. |

CoinGecko aggregation would change the provider's price meaning and can require
credentials under the current documented API plan. Replacing the individual
ticker endpoint is therefore not compatible with the existing provider key and
access behavior. The adapter keeps ticker selection semantics explicit; it
does not claim a market-wide or volume-weighted price.

## Retired compatibility keys

Retired entries in `src/providers/retired-providers.ts` remain parseable so
saved settings are preserved, but cannot construct a request. Public docs were
reviewed before considering restoration; documentation for a public endpoint
does not establish reliable credential-free access, spot/derivative equivalence,
or a live working market. No live restoration probe is claimed here.

| Key | Official reference | Audit disposition |
| --- | --- | --- |
| `binanceFutures` | [USDⓈ-M Futures symbol price ticker](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Symbol-Price-Ticker) | Derivatives price semantics differ from spot; keep retired until a complete public-access and compatibility probe is approved. |
| `bit2c` | [Bit2C API](https://bit2c.co.il/home/api?language=en-US) | Current public availability/market contract is not established by the reference alone. |
| `bitmex` | [BitMEX instruments](https://docs.bitmex.com/api-explorer/get-instruments) | Instrument/contract price semantics; do not infer a spot pair. |
| `bybit` | [Bybit V5 market tickers](https://bybit-exchange.github.io/docs/v5/market/tickers) | Unified endpoint requires an explicit category; restoring requires validating spot semantics and current access. |
| `bybitPerpetual` | [Bybit V5 market tickers](https://bybit-exchange.github.io/docs/v5/market/tickers) | Derivatives category/contract semantics; never substitute spot. |
| `cryptocompare` | [CoinDesk Data API authentication](https://developers.coindesk.com/documentation/data-api/introduction) | Current public data access requires authentication; no credentials are added to the extension. |

The old README names CoinMarketCap, BTCChina and WEX only in historical
contributor attribution. They are not active registry keys and are not restored
by this audit. Huobi is now named HTX in the UI/docs while its saved `huobi`
key remains supported.

## Live evidence

The health script in `scripts/tools/provider-health.ts` probes active default
pairs and Coinbase USD/BTC/ETH to GEL using public endpoints, with a 10-second
timeout, manual redirect handling, bounded JSON reads and sequential pacing.
It is an opt-in live check, not deterministic CI; results depend on runner
region, service availability, current market status and rate limits. On
2026-12-18, direct probes used 5-second timeouts, disabled redirects and
response byte caps (4 KiB HTX; 500 KiB Poloniex). Both returned HTTP 200 without
redirects. HTX returned 303 bytes with `status=ok`, a matching
`market.btcusdt.detail.merged` channel, millisecond `ts` and `tick.close`.
Poloniex returned 328,470 bytes; its BTC_USDT row had separate `closeTime` and
`ts` millisecond values. This confirms current endpoint shape only, not quote
truth, trade-time semantics beyond the official field descriptions, or
freshness. Provider health output must not be read as proof of those claims.
