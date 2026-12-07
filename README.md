# gnome-shell-bitcoin-markets

![Screenshot](https://github.com/rossigee/gnome-shell-bitcoin-markets/blob/master/data/screenshot.png?raw=true)

Displays Bitcoin and Altcoin market information in the Gnome Shell.

## Compatibility and providers

GNOME Shell 51. The following 18 public adapters passed live API probes: Binance Spot, Bitfinex, BitPay, Bitso, Bitstamp, BTC Markets, Buda, CEX.IO, Coinbase, CoinGecko, Gate, HitBTC, HTX, Kraken, KuCoin, MEXC, Paymium and Poloniex. Individual pairs and access may vary by region. Coinbase supports BTC/USD, ETH/USD, USD/GEL, BTC/GEL and ETH/GEL. Previously saved unsupported provider configurations are preserved for editing.

## Installation and updates

Releases are distributed as ordinary GNOME extension ZIP archives with SHA-256 checksums through [GitHub Releases](https://github.com/Vyachean/gnome-shell-bitcoin-markets/releases). No project-specific installer or updater is provided.

[Extstream](https://github.com/Vyachean/extstream) is the recommended external updater for independently distributed extensions. **Current compatibility limitation:** Bitcoin Markets retains the upstream UUID `bitcoin-markets@ottoallmendinger.github.com`, which is listed in the [official GNOME extension catalog](https://extensions.gnome.org/extension/648/bitcoin-markets/). Extstream explicitly refuses catalog-listed UUIDs. Do not bypass this check or assume that Extstream can install this fork. Support requires a separately reviewed resolution of this identity conflict.

Until then, download the intended release ZIP and checksum, and install manually as the desktop user:

```sh
sha256sum -c gnome-shell-bitcoin-markets.zip.sha256
gnome-extensions install --force gnome-shell-bitcoin-markets.zip
```

Log out and back in to load the extension, and enable it if necessary. Use the same procedure with a previous compatible release to roll back. Back up your settings before upgrading. The checksum detects corruption, not publisher authenticity.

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

## Development

Use Node.js 24+, GJS, gettext, GLib schema tools and Python 3. Run `npm ci --ignore-scripts` and `npm run check`. Build archives with `npm run build && npm run package`. GNOME Shell 51 integration tests run in CI.

On most systems you can use `journalctl /usr/bin/gnome-shell -f` to get log output from this (and other) extensions.

## Contributors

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

## Tips

Bitcoin 3MuUGXgSyZXdqdgn6V4VxGBR3dtA92w1C1
