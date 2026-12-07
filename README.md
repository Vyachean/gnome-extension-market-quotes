# gnome-shell-bitcoin-markets

![Screenshot](https://github.com/rossigee/gnome-shell-bitcoin-markets/blob/master/data/screenshot.png?raw=true)

Displays Bitcoin and Altcoin market information in the Gnome Shell.

## Compatibility and providers

GNOME Shell 51. The following 18 public adapters passed live API probes: Binance Spot, Bitfinex, BitPay, Bitso, Bitstamp, BTC Markets, Buda, CEX.IO, Coinbase, CoinGecko, Gate, HitBTC, HTX, Kraken, KuCoin, MEXC, Paymium and Poloniex. Individual pairs and access may vary by region. Coinbase supports BTC/USD, ETH/USD, USD/GEL, BTC/GEL and ETH/GEL. Previously saved unsupported provider configurations are preserved for editing.

## Installation

Download `bitcoin-markets-update.py` from the [published release](https://github.com/Vyachean/gnome-shell-bitcoin-markets/releases). Run as your desktop user (not root):

```sh
python3 bitcoin-markets-update.py install
python3 bitcoin-markets-update.py check
python3 bitcoin-markets-update.py update
python3 bitcoin-markets-update.py rollback
```

The updater downloads the latest published stable release from this fork, verifies the ZIP checksum and GNOME compatibility, and retains the previous installation. It does not modify GSettings. Log out and back in after installation, update or rollback; enable with `gnome-extensions enable bitcoin-markets@ottoallmendinger.github.com` if necessary.

For manual installation or an explicit older release, download the archive and checksum from the intended release and use:

```sh
python3 bitcoin-markets-update.py install-local gnome-shell-bitcoin-markets.zip gnome-shell-bitcoin-markets.zip.sha256 --tag v1.0.0
```

Replace the example tag with the downloaded release tag. The checksum detects corrupted downloads; it is not an independent signature.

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
