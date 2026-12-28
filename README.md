# Market Quotes

Display compact, configurable market quotes directly in the GNOME Shell panel. Track fiat exchange rates and cryptocurrency prices; available instruments depend on the provider.

Frankfurter supplies daily blended reference rates from official sources, including supported metals. These are not live trade prices, and values for a date may be revised during the day. See the provider price contract audit for details.

## Installation and updates

Market Quotes is an independently maintained successor to the original Bitcoin Markets extension. Its UUID is `market-quotes@vyachean.github.io`; it does not replace the original GNOME Extensions listing or share its settings. Upstream contributors and licensing are retained.

### Recommended: Extstream

Install or upgrade to [Extstream 1.1.0 or later](https://github.com/Vyachean/extstream#install). In a running GNOME 51 Wayland session, run:

```sh
extstream install https://github.com/Vyachean/gnome-extension-market-quotes
```

Review the source and select `y` for update notifications (recommended), or `a` to authorize automatic delivery. Enter cancels. Log out and back in to let GNOME discover the extension, then enable Market Quotes in the Extensions app.

To update manually from your desktop session:

```sh
extstream update market-quotes@vyachean.github.io
```

GNOME applies delivered updates at a later Shell startup. Extstream does not enable extensions or change their settings. Existing files require explicit adoption; see the [Extstream user guide](https://github.com/Vyachean/extstream/blob/v1.1.0/docs/user-guide.md) for adoption, periodic checks and recovery. Native updates do not create a new rollback backup.

### Manual installation

Download `market-quotes.shell-extension.zip` from [GitHub Releases](https://github.com/Vyachean/gnome-extension-market-quotes/releases/latest). From the download directory, run:

```sh
sha256sum market-quotes.shell-extension.zip
```

Compare the output with the SHA-256 digest shown next to the ZIP in the release's **Assets** section. If they differ, do not install the ZIP. If they match, run:

```sh
gnome-extensions install market-quotes.shell-extension.zip
```

Log out and back in, then enable Market Quotes in the Extensions app. The checksum detects corruption, not publisher authenticity.

CI downloads and pins the public v1.1.6 ZIP by its published SHA-256, inspects its
identity and license, and exercises the candidate package in a disposable GNOME 51
session. The isolated acceptance run also transfers fixture settings through the
documented dconf dump/load paths, checks that malformed legacy data and the original
path survive, then starts Shell again and reads the fork settings. These checks do
not replace optional observations on a physical GNOME desktop; the manual install
command remains intended for a user's own session.

### Migrating from the original extension

The fork has a separate settings path. There is no automatic migration or overwrite of existing settings. If you want to transfer the original configuration, disable the original extension, back up both settings paths and explicitly load the old configuration into the new path before enabling the fork. Run these commands as your desktop user, with the new extension disabled:

```sh
gnome-extensions disable bitcoin-markets@ottoallmendinger.github.com
dconf dump /org/gnome/shell/extensions/bitcoin-markets/ > bitcoin-markets-original.ini
dconf dump /org/gnome/shell/extensions/market-quotes/ > market-quotes-backup.ini
```

Inspect both backups. If the original file contains the desired settings and you intend to replace matching settings in the fork, run:

```sh
dconf load /org/gnome/shell/extensions/market-quotes/ < bitcoin-markets-original.ini
```

This copies saved indicator data without modifying the original path. Unsupported providers and malformed indicators remain available for explicit repair in preferences. The original extension can remain installed but should be disabled to avoid duplicate panel indicators.

## Compatibility and providers

GNOME Shell 51. The 19 configured public adapters are Binance Spot, Bitfinex, BitPay, Bitso, Bitstamp, BTC Markets, Buda, CEX.IO, Coinbase, CoinGecko, Frankfurter, Gate, HitBTC, HTX, Kraken, KuCoin, MEXC, Paymium and Poloniex. Individual pairs and access may vary by region; registry presence does not mean a current live probe succeeded. Coinbase supports fiat rates such as USD/GEL as well as BTC/USD, ETH/USD, BTC/GEL and ETH/GEL. CoinGecko uses a matching individual exchange ticker, not an aggregate market price. Stock, commodity and other non-currency quotes are not currently supported. Previously saved unsupported provider configurations are preserved for editing. See the [provider price contract audit](docs/provider-price-contracts.md) for price meaning, source-time handling and live probe limitations.

Preferences save automatically; there is no Apply button. Valid discrete changes such as the provider, Show Change, update-interval unit, adding, reordering, removing or resetting an indicator are saved immediately. Typed text in Base, Quote, Format and the update-interval amount is saved after a short pause, and closing preferences saves any valid pending edit. Invalid text is marked in its row and never written; the last saved value for that indicator is kept. If settings were changed elsewhere while you have pending edits, preferences report the conflict and offer to reload the saved values instead of overwriting them.

Preference suggestions are available inline from 15 configured providers. Focus or type in Base and Quote, or use the in-field chevron, to see at most 30 filtered candidates. Explicit-pair providers suggest reported pairs; BitPay and Coinbase return base-conditioned conversion rates; CoinGecko returns fresh ticker targets for the selected coin ID from page one. Suggestions are partial hints, not complete or authoritative lists. Catalogs are fetched automatically when an editor opens and reused through the in-memory cache. CEX.IO's `currency_limits` response establishes pair hints but does not establish current trading status; CoinGecko's ticker targets may omit results beyond page one. The cache holds at most eight entries total. The shared transport response limit is 2 MiB. Binance Spot discovery stays disabled because a bounded live request exceeded that limit. Provider response sizes and availability can change.

## Quote refresh and freshness

Each provider has one in-flight request at a time. Its configured interval is the
minimum delay after a response completes before the next URL can be requested. Unique
URLs take turns; indicators sharing a URL reuse its response and do not consume another
request slot. Auto preserves the current round-robin cadence: with N unique URLs, a URL
is revisited after N request slots. For three distinct Coinbase base currencies, that
is at least three minutes, plus the time spent on requests in between. Each indicator
can request a slower cadence from 5 seconds to 24 hours; a request never runs faster
than its provider minimum. Indicators sharing one URL share a request and use the
fastest requested cadence. The editor shows the provider minimum and effective cadence.
A request is bounded to 30 seconds. The HTTP transport also enforces a rolling per-host budget of eight requests
per second; provider scheduling is slower and single-flight. Settings changes cannot
bypass the shared interval or server cooldown. Adding, removing, or reordering targets
preserves attempt times for URLs that remain configured, and oldest-attempt-first
selection rotates ordinary polling among configured URLs. Manual refresh requests are
coalesced by URL and share the provider's request budget. When manual work and ordinary
polling are both queued, the scheduler alternates between them; manual refresh is not
priority work and may wait behind ordinary polls and cooldowns. This balances the two
queues under steady polling but does not guarantee a fixed completion time or absolute
starvation bound during outages, repeated reconfiguration, or other interruptions.

A neutral clock marker identifies a retained quote when an update is delayed or fails;
the last valid value remains visible and usable by the calculator. A warning is reserved
for a quote with no usable value. The popup identifies the provider and pair, shows elapsed
time since the last successful update, and estimates the next update from URL due time,
effective cadence and shared provider deadlines. The estimate is scheduler timing, not a
promise about request completion. It also shows the reference date and identifies queued,
in-flight, cooldown, offline and unavailable states. The calculator
labels conversions made with retained data as using the last known rate. The age
threshold accounts for unique URL cadences and the 30-second request deadline.
That threshold is a stale-warning bound, not a guarantee
that a provider will return a fresh market value; outages and server cooldowns can
extend it. Receipt time is not the market source timestamp. Age checks
use monotonic elapsed time and conservatively account for wall-clock advances (including
suspend); a forward clock adjustment can also mark a quote outdated.

## Quick currency calculator

Each indicator popup includes base and quote amount fields. Enter an amount in either
field to convert using the latest valid positive rate for that indicator. The edited
amount stays intact when a new quote arrives; an outdated quote remains usable and is
identified as the last known rate. Conversion output is rounded to 12 significant
digits and uses exponential notation when needed to retain very small representable
values.

## Format options

### Base options

| option | result                                       |
| ------ | -------------------------------------------- |
| b      | base currency code                           |
| bs     | base currency symbol \|\| base currency code |
| btc    | btc symbol                                   |

### Value options

| option         | result                                   |
| -------------- | ---------------------------------------- |
| v              | value                                    |
| mv             | value divided by 1000                    |
| kv             | value multiplied by 1000                 |
| satv           | value multiplied by 1e8                  |
| mv0            | value divided by 1000 with 0 decimals    |
| mv1            | value divided by 1000 with 1 decimal     |
| mv2            | value divided by 1000 with 2 decimals    |
| ...            | ...                                      |
| mv8            | value divided by 1000 with 8 decimals    |
| kv0            | value multiplied by 1000 with 0 decimals |
| kv1            | value multiplied by 1000 with 1 decimal  |
| kv2            | value multiplied by 1000 with 2 decimals |
| ...            | ...                                      |
| kv8            | value multiplied by 1000 with 8 decimals |
| satv0          | value multiplied by 1e8 with 0 decimals  |
| satv1          | value multiplied by 1e8 with 1 decimal   |
| satv2          | value multiplied by 1e8 with 2 decimals  |
| ...            | ...                                      |
| satv8          | value multiplied by 1e8 with 8 decimals  |
| raw            | raw value without additional formatting  |
| moscow         | moscow time                              |
| moscow!segment | moscow time as segment characters        |

### Quote options

| option | result                                         |
| ------ | ---------------------------------------------- |
| q      | quote currency code                            |
| qs     | quote currency symbol \|\| quote currency code |

Currency symbols for `{bs}` and `{qs}` come from the running GNOME runtime's
`Intl.NumberFormat` (`currencyDisplay: "narrowSymbol"`) and its ICU/CLDR data, so
symbols can vary by locale and runtime version. Bitcoin is a local exception and
always displays `₿`; `{btc}` remains available for backward compatibility. ETH and
unrecognized codes remain readable codes when Intl has no currency symbol. `{v}`
precision continues to use the extension's preserved legacy metadata.

## Development

Use Node.js 24+, GJS, gettext, GLib schema tools and Python 3. Run `npm ci --ignore-scripts` and `npm run check`. Build archives with `npm run build && npm run package`. GNOME Shell 51 integration tests run in CI.

To generate the rendered panel, popup and preferences demonstration screenshots, run the **Demonstration screenshots** workflow manually from GitHub Actions, or run `gh workflow run screenshots.yml`. It runs the packaged extension in the same offline GNOME Shell 51 container as integration CI and uploads panel, popup and preferences captures plus logs. The workflow captures the scenario twice and checks decoded PNG pixels match before it reports the images as suitable for visual review; generated artifacts are not published automatically.

On most systems you can use `journalctl /usr/bin/gnome-shell -f` to get log output from this (and other) extensions.

## Original project contributors

These are historical contributions to the original project. They do not imply
that the named provider integrations are currently supported. Huobi was renamed
to HTX; the legacy `huobi` settings key remains supported. See the [provider
price contract audit](docs/provider-price-contracts.md) for current adapter
semantics and limitations.

- https://github.com/filidorwiese - Altcoin support, CoinMarketCap and Poloniex support
- https://github.com/fearenales - Popup settings implementation, BTCChina support
- https://github.com/b00bl1k - WEX support
- https://github.com/osiux - Bitso support
- https://github.com/brunobertoldi - Bitfinex support
- https://github.com/eloo - Kraken support
- https://github.com/plehatron - CEX.io support
- https://github.com/h6w - BTCMarkets.net support
- https://github.com/vecr25 - Binance support
- https://github.com/joaoescribano - CoinGecko support
- https://github.com/volandku - BitMEX support
- https://github.com/HawtDogFlvrWtr - CryptoCompare support
- https://github.com/jpereira - Blinktrade support
- https://github.com/WeirdFishBK201 - Huobi support
- https://github.com/thanhnguyennguyen - HitBTC, Kucoin, and BinanceFutures support
- https://github.com/omerta - Buda support
- https://github.com/sha-265 - Bit2C support
- https://github.com/proro485 - Gate.io, MEXC support
