# Provider market catalogs

Preferences request a catalog only after the user selects **Load markets**. Discovery is a suggestion: manual base and quote fields remain editable, saved pairs are never rewritten, and Apply never depends on a catalog request.

Validated catalogs are kept in memory for six hours. A failed refresh can show the last validated cache as stale. The cache holds at most eight provider catalogs and 20,000 pairs per provider. Requests use the existing HTTPS-only JSON transport, which rejects redirects, caps response size and time, and applies its per-host request limit. No credentials are sent and no pagination is used. Preferences closing cancels active requests. There are no persistence writes or background refreshes.

| Provider | Public endpoint | Authentication / limits / pagination | Pair selection and quote compatibility |
| --- | --- | --- | --- |
| Binance | `https://data-api.binance.vision/api/v3/exchangeInfo` | Public market data; exchange info request weight is documented as 1; one response, no pagination. | Keeps `TRADING` rows and their `baseAsset`/`quoteAsset` fields. These concatenate to the symbol used by the extension's public ticker endpoint. |
| Kraken | `https://api.kraken.com/0/public/AssetPairs` | Public endpoint, no credentials; one response, no pagination. Public call limits are provider-managed. | Keeps `status: online`. Uses the result's `base` and `quote` values for requests, not the human `wsname`, because the current ticker implementation constructs the request and result key from provider-native identifiers. `wsname` is retained as optional display metadata. |
| HitBTC | `https://api.hitbtc.com/api/3/public/symbol` | Public endpoint explicitly requires no API key; one response, no pagination. | Keeps spot rows with `status: working` and their `base_currency`/`quote_currency` values, which match the existing slash-free ticker symbol format. |

These catalogs are treated as partial hints even when an endpoint documents a full current market list. Exchange availability can change after a catalog response, and a valid catalog entry does not prove that a later quote request will succeed. Other active providers currently have no catalog capability configured: some expose only independent currency lists or per-base rates, and those cannot safely establish quote-pair relationships for this extension.

The parsers bound catalog size and validate symbols before exposing rows to the preferences UI. There is no pagination to exhaust or silently truncate; a response above the accepted bound is rejected and the user can continue with manual entry.
