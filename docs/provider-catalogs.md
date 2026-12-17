# Provider suggestions

Preferences load suggestions only after the user selects **Load markets**. Suggestions never rewrite the editable base/quote values or saved settings. Apply does not depend on network availability. A market list is a partial hint; market state can change after it is read and successful quote polling remains authoritative for displayed data. Unsupported providers retain manual entry.

The current implemented capability is **explicit pairs**: each suggested quote is shown only for a base appearing with that quote in the provider's response. No Cartesian products are constructed. Quote-only, base-conditioned, independent currency-list, and fixed-value capabilities are not yet exposed in the UI; their absence is intentional where the current ticker endpoint does not establish a compatible quote relationship.

Catalog transport uses the existing HTTPS-only JSON request path: redirects are rejected, body and time are bounded, per-host limits apply, there are no credentials, and requests are not paginated. There is no response-cap increase for catalogs. A parser rejects empty, malformed, or over-20,000-pair catalogs. At most eight catalogs are cached in memory for six hours; a failed refresh can expose the last validated cache as stale. Closing preferences or changing provider cancels obsolete requests. No catalog is persisted or polled in the background.

## Catalog endpoint audit

Every active implementation in `src/providers/index.ts` was reviewed. “Partial” means suggestions describe returned current rows, not a guarantee that the provider will continue accepting the pair. Endpoint and field descriptions below follow the providers' official API references; a bounded live response-size sample was not recorded in this implementation, so the local transport cap remains the acceptance boundary.

| Provider key | Capability / endpoint | Access, limits, pagination and response | Identifier semantics, completeness and fallback |
| --- | --- | --- | --- |
| Binance | Explicit pairs: `GET https://data-api.binance.vision/api/v3/exchangeInfo` | Public market-data host, no key; one response, no pagination. Exchange info is broad and may exceed the shared body cap; rejected responses leave manual entry available. | `baseAsset` / `quoteAsset`, only `TRADING`; partial current spot pairs. |
| Bitfinex | No suggestions. Official legacy `/v1/symbols` lists symbols, but its identifiers need normalization to the extension's ticker endpoint and documented current pair state was not verified. | Public legacy metadata; response bound/completeness not verified. | Manual entry; do not infer relationship from independent asset names. |
| BitPay | Base-conditioned quote values are available from `/api/rates/{base}`, but values are conversion rates rather than market pairs. Not surfaced pending a typed quote-only UI capability. | Public, targeted per selected base; no pagination documented. | Manual entry; do not imply exchange pairs. |
| Bitso | Explicit pairs: `GET https://api.bitso.com/v3/available_books` | Public, no credentials; one response, no pagination documented. | `payload[].book` uses `major_minor`; split into native ticker base/quote, partial current books. |
| Bitstamp | No suggestions. Trading-pair metadata endpoint and exact correspondence to current `/ticker/{base}{quote}` behavior not verified. | Official API index reviewed; bounds/completeness not established. | Manual entry. |
| BTC Markets | Explicit pairs: `GET https://api.btcmarkets.net/v3/markets` | Public, no credentials; one response, no pagination. Compact market configuration list; shared cap applies. | `marketId`, `baseAssetName`, `quoteAssetName`; only `Online` rows; partial current markets. |
| Buda | No suggestions. Its ticker is pair-targeted; no compact supported-market list was verified in the reviewed docs. | No catalog request. | Manual entry. |
| CEX.IO | No suggestions. `/api/currency_limits` is documented in the provider but its response and correspondence to ticker-valid pairs were not verified. | Public endpoint; completeness and response bound not verified. | Manual entry. |
| Coinbase | Base-conditioned quote rates: `/v2/exchange-rates?currency={base}`. Not surfaced because returned conversion rates are not exchange-pair guarantees. | Public, targeted to user-selected base; no pagination documented. | Do not represent rates as explicit markets; manual entry. |
| CoinGecko | No suggestions. Its coin list is not a quote compatibility list, while ticker discovery is coin-targeted and may return paginated exchange tickers. | Public API; no targeted bounded catalog path verified. | Manual entry. |
| Gate | No suggestions in this batch. `/api/v4/spot/currency_pairs` is an explicit-pair candidate, but endpoint field/state and response-size behavior were not verified against a bounded sample. | Public endpoint candidate; pagination/size not verified. | Manual entry until validated. |
| HitBTC | Explicit pairs: `GET https://api.hitbtc.com/api/3/public/symbol` | Public, no API key; one response, no pagination documented. | `base_currency` / `quote_currency`; only `spot` + `working`; partial current pairs. |
| HTX (`huobi` alias) | No suggestions. `/v1/common/symbols` exposes symbol metadata but its symbols do not directly match the provider's entered base/quote spelling in all cases; normalization was not verified. | Public metadata; response size not sampled. | Manual entry, including stable `huobi` alias. |
| Kraken | Explicit pairs: `GET https://api.kraken.com/0/public/AssetPairs` | Public, no credentials; one response, no pagination. Provider-managed public limits. | Request-native `base` / `quote` identifiers for online rows; `wsname` is display-only. Partial current pairs. |
| KuCoin | No suggestions. The provider's documented ticker endpoint is pair-targeted; a compact all-market endpoint and exact response semantics were not validated in this batch. | No catalog request. | Manual entry. |
| MEXC | No suggestions. Exchange info is a candidate but full response size under the existing transport cap was not established. | Public candidate; no pagination verified. | Manual entry until bounded response validation. |
| Paymium | No suggestions. The provider exposes pair-specific ticker behavior; no verified compact pair list was found in the reviewed references. | No catalog request. | Manual entry. |
| Poloniex | Explicit pairs: `GET https://api.poloniex.com/markets` | Public reference data; one response, no pagination described. Full symbol list may be broad; shared body cap rejects oversized data. | `symbol`, `baseCurrencyName`, `quoteCurrencyName`; only `state: NORMAL`, partial current spot pairs. |

Retired provider keys are not included in suggestion discovery and continue to reject requests. Future quote-only or independent-list support requires a discriminated suggestion capability and matching UI behavior before any provider values are exposed.

## Official references

- Binance [Spot REST API](https://developers.binance.com/en/docs/products/spot/rest-api)
- Bitso [List Available Books](https://docs.bitso.com/bitso-api/docs/list-available-books)
- BTC Markets [List Active Markets](https://docs.btcmarkets.net/doc/)
- BitPay [API](https://bitpay.com/api)
- Coinbase [Exchange Rates](https://developers.coinbase.com/api/v2#exchange-rates)
- Poloniex [Reference Data](https://api-docs.poloniex.com/spot/api/public/reference-data)
- Kraken [Public market data](https://www.kraken.com/help/api#public-market-data)
- HitBTC [API 3](https://api.hitbtc.com/)
