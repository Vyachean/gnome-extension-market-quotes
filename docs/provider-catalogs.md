# Provider suggestions

Preferences load suggestions only after the user selects **Load markets**. Suggestions never rewrite the editable base/quote values or saved settings. Apply does not depend on network availability. A market list is a partial hint; market state can change after it is read and successful quote polling remains authoritative for displayed data. Unsupported providers retain manual entry.

Suggestion capabilities are discriminated. **Explicit pairs** show a quote only for a base appearing with it in the provider's response. **Base-conditioned rates** show quotes returned for the selected base, but explicitly do not claim to be exchange pairs. No Cartesian products are constructed. Independent currency lists and fixed values are not exposed.

Catalog transport uses the existing HTTPS-only JSON request path: redirects are rejected, body and time are bounded, per-host limits apply, there are no credentials, and requests are not paginated. The existing `MAX_RESPONSE_BYTES` limit is 2 MiB and is unchanged. Parsers reject empty or malformed catalogs, pair catalogs over 20,000 pairs, and rate catalogs over 2,000 quotes. At most eight cache entries total are held in memory for six hours: pair catalogs use one provider-only entry, while base-conditioned rate catalogs use one entry per normalized base currency. A failed refresh can expose the last validated cache as stale. Closing preferences or changing provider cancels obsolete requests; base edits invalidate only base-conditioned rate loads. No catalog is persisted or polled in the background.

## Catalog endpoint audit

Every active implementation in `src/providers/index.ts` was reviewed. “Partial” means suggestions describe returned current rows, not a guarantee that the provider will continue accepting the pair. The five newly enabled endpoints were probed on 2026-12-17 with a 12-second timeout and a reader that stops at 2 MiB + 1 byte; all reported complete responses below the shared cap. Counts are the rows passing this extension's eligibility filters. Samples are observations, not a completeness guarantee; official references define the fields and semantics.

| Provider key | Capability / endpoint | Access, limits, pagination and response | Identifier semantics, completeness and fallback |
| --- | --- | --- | --- |
| Binance | No suggestions. `GET /api/v3/exchangeInfo` remains disabled. | Public, weight 20, no pagination. A bounded live request with `permissions=SPOT&showPermissionSets=false&symbolStatus=TRADING` returned HTTP 200 but exceeded 2 MiB; the shared body cap rejects it. | Do not advertise discovery until a bounded sample fits; ticker polling remains separate. |
| Bitfinex | No suggestions. Official legacy `/v1/symbols` lists symbols, but its identifiers need normalization to the extension's ticker endpoint and documented current pair state was not verified. | Public legacy metadata; response bound/completeness not verified. | Manual entry; do not infer relationship from independent asset names. |
| BitPay | Base-conditioned rates: `GET https://bitpay.com/api/rates/{base}`. | Public, no key; selected-base response, no pagination documented. Transport cap and timeout apply. | Response `code` identifies the quote currency and `rate` is the rate for one base unit; suggestions remain rates, not market pairs. |
| Bitso | Explicit pairs: `GET https://api.bitso.com/v3/available_books` | Public, no credentials; one response, no pagination documented. | `payload[].book` uses `major_minor`; split into native ticker base/quote, partial current books. |
| Bitstamp | Explicit pairs: `GET https://www.bitstamp.net/api/v2/markets/`. | Public, no credentials; one full-list response, no pagination documented. Live sample: 107,972 bytes, 278 rows, 251 eligible SPOT rows. API docs quote a 600-request/10-minute IP limit for API calls. | Uses `base_currency` / `counter_currency`; `market_symbol` must equal their concatenation, matching the existing lower-case ticker path. Filters to `market_type=SPOT`, `trading=Enabled`, `matching=Enabled`; partial current markets. Manual values remain supported. |
| BTC Markets | Explicit pairs: `GET https://api.btcmarkets.net/v3/markets` | Public, no credentials; one response, no pagination. Compact market configuration list; shared cap applies. | `marketId`, `baseAssetName`, `quoteAssetName`; only `Online` rows; partial current markets. |
| Buda | Explicit pairs: `GET https://www.buda.com/api/v2/markets`. | Public, no key; docs return all markets in one `markets` list, no pagination or request rate limit stated. Live sample: 9,244 bytes, 26 markets, 26 not disabled. | `base_currency` / `quote_currency` are base and payment currencies; `id` must equal `BASE-QUOTE`, matching the extension ticker's market ID. Filters `disabled=false`; partial current markets. Manual values remain supported. |
| CEX.IO | Explicit pair hints: `GET https://cex.io/api/currency_limits`. | Public, no key; docs say limits cover all pairs in one response; pagination and request rate limit not specified. Live sample: 115,542 bytes, 766 pairs. | `data.pairs[].symbol1` / `symbol2` are used by this provider's ticker path and checked ticker response `BASE:QUOTE`. Endpoint documents order limits, not live trading status, so rows are pair suggestions but active status is unverified; manual values remain supported. |
| Coinbase | Base-conditioned rates: `GET https://api.coinbase.com/v2/exchange-rates?currency={base}`. | Public, no key; one selected-base response, no pagination documented. Transport cap and timeout apply. | `data.currency` must match the requested base; `data.rates` keys are quote currencies and values are rates for one base unit. These are conversion rates, not exchange-pair guarantees. |
| CoinGecko | No suggestions. Its coin list is not a quote compatibility list, while ticker discovery is coin-targeted and may return paginated exchange tickers. | Public API; no targeted bounded catalog path verified. | Manual entry. |
| Gate | Explicit pairs: `GET https://api.gateio.ws/api/v4/spot/currency_pairs`. | Public, no auth; single list, no pagination documented. Live sample: 1,084,602 bytes, 2,119 eligible of 2,119 rows. | `base`, `quote`, `id`, and `trade_status` documented; `id` must match `BASE_QUOTE`, the ticker's `currency_pair`. Filters `tradable`, `buyable`, `sellable`; partial current spot markets. Response is near half the 2 MiB cap; if it grows beyond the cap, discovery fails and manual entry remains available. |
| HitBTC | Explicit pairs: `GET https://api.hitbtc.com/api/3/public/symbol` | Public, no API key; one response, no pagination documented. | `base_currency` / `quote_currency`; only `spot` + `working`; partial current pairs. |
| HTX (`huobi` alias) | No suggestions. `/v1/common/symbols` exposes symbol metadata but its symbols do not directly match the provider's entered base/quote spelling in all cases; normalization was not verified. | Public metadata; response size not sampled. | Manual entry, including stable `huobi` alias. |
| Kraken | Explicit pairs: `GET https://api.kraken.com/0/public/AssetPairs` | Public, no credentials; one response, no pagination. Provider-managed public limits. | Request-native `base` / `quote` identifiers for online rows; `wsname` is display-only. Partial current pairs. |
| KuCoin | Explicit pairs: `GET https://api.kucoin.com/api/v2/symbols` (“Get All Symbols”). | Public; documented rate-limit weight 4; one `data` list, no pagination documented. Live sample: 691,929 bytes, 967 enabled symbols. | `baseCurrency`, `quoteCurrency`, `symbol`, and `enableTrading` document spot pair eligibility. Requires `symbol=BASE-QUOTE`, matching this provider's level1 ticker. Filters `enableTrading=true`; partial current spot markets. |
| MEXC | Candidate explicit pairs: official Spot `GET /api/v3/exchangeInfo`; the official API page also documents a default-symbols endpoint. | Public; exchange info can return broad symbol metadata. Pagination and bounded response size not established here. | `symbols[]` contains native pair metadata; verify status, base/quote spelling against the provider ticker, and body size before enabling. |
| Paymium | No suggestions. The provider exposes pair-specific ticker behavior; no verified compact pair list was found in the reviewed references. | No catalog request. | Manual entry. |
| Poloniex | Explicit pairs: `GET https://api.poloniex.com/markets` | Public reference data; one response, no pagination described. Full symbol list may be broad; shared body cap rejects oversized data. | `symbol`, `baseCurrencyName`, `quoteCurrencyName`; only `state: NORMAL`, partial current spot pairs. |

Retired provider keys are not included in suggestion discovery and continue to reject requests. MEXC remains disabled until its broad endpoint fits the transport cap and its pair status semantics are checked. CEX.IO's metadata describes pair order limits rather than current trading state, so its suggestions have weaker current-status evidence than the other four newly enabled catalogs.

## Official references

- Binance [Spot REST API](https://developers.binance.com/en/docs/products/spot/rest-api)
- Bitso [List Available Books](https://docs.bitso.com/bitso-api/docs/list-available-books)
- BTC Markets [List Active Markets](https://docs.btcmarkets.net/doc/)
- BitPay [Retrieve rates for a base currency](https://developer.bitpay.com/reference/retrieve-all-the-rates-for-a-given-cryptocurrency)
- Coinbase [Exchange Rates](https://developer.coinbase.com/api/v2#exchange-rates)
- Binance [Exchange Information parameters](https://developers.binance.com/en/docs/products/spot/rest-api#exchange-information)
- Poloniex [Reference Data](https://api-docs.poloniex.com/spot/api/public/reference-data)
- Kraken [Public market data](https://www.kraken.com/help/api#public-market-data)
- HitBTC [API 3](https://api.hitbtc.com/)
- Gate [Spot API v4](https://www.gate.com/docs/developers/apiv4/en/spot/)
- KuCoin [Get Symbol](https://www.kucoin.com/docs-new/3473247e0)
- Bitstamp [API v2](https://www.bitstamp.net/api/)
- Buda [API](https://api.buda.com/en/)
- CEX.IO [REST API](https://docs.cex.io/)
- MEXC [Spot API v3](https://mexcdevelop.github.io/apidocs/spot_v3_en/)
