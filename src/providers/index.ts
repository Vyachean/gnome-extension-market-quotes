import type * as BaseProvider from "./BaseProvider.js";

export * as BaseProvider from "./BaseProvider.js";

import * as ProviderBinance from "./ProviderBinance.js";
import * as ProviderBinanceFutures from "./ProviderBinanceFutures.js";
import * as ProviderBit2C from "./ProviderBit2C.js";
import * as ProviderBitfinex from "./ProviderBitfinex.js";
import * as ProviderBitMEX from "./ProviderBitMEX.js";
import * as ProviderBitPay from "./ProviderBitPay.js";
import * as ProviderBitso from "./ProviderBitso.js";
import * as ProviderBitstamp from "./ProviderBitstamp.js";
import * as ProviderBuda from "./ProviderBuda.js";
import * as ProviderBTCMarkets from "./ProviderBTCMarkets.js";
import * as ProviderCexio from "./ProviderCexio.js";
import * as ProviderCoinbase from "./ProviderCoinbase.js";
import * as ProviderCoinGecko from "./ProviderCoinGecko.js";
import * as ProviderCryptoCompare from "./ProviderCryptoCompare.js";
import * as ProviderGate from "./ProviderGate.js";
import * as ProviderHitBTC from "./ProviderHitBTC.js";
import * as ProviderHTX from "./ProviderHTX.js";
import * as ProviderKraken from "./ProviderKraken.js";
import * as ProviderKucoin from "./ProviderKucoin.js";
import * as ProviderMEXC from "./ProviderMEXC.js";
import * as ProviderPaymium from "./ProviderPaymium.js";
import * as ProviderPoloniex from "./ProviderPoloniex.js";
import * as ProviderBybit from "./ProviderBybit.js";
import * as ProviderBybitPerpetual from "./ProviderBybitPerpetual.js";

const htx = new ProviderHTX.Api();

export const Providers: Record<string, BaseProvider.Api> = {
  binance: new ProviderBinance.Api(),
  binanceFutures: new ProviderBinanceFutures.Api(),
  bit2c: new ProviderBit2C.Api(),
  bitfinex: new ProviderBitfinex.Api(),
  bitmex: new ProviderBitMEX.Api(),
  bitpay: new ProviderBitPay.Api(),
  bitso: new ProviderBitso.Api(),
  bitstamp: new ProviderBitstamp.Api(),
  btcmarkets: new ProviderBTCMarkets.Api(),
  buda: new ProviderBuda.Api(),
  bybit: new ProviderBybit.Api(),
  bybitPerpetual: new ProviderBybitPerpetual.Api(),
  cexio: new ProviderCexio.Api(),
  coinbase: new ProviderCoinbase.Api(),
  coingecko: new ProviderCoinGecko.Api(),
  cryptocompare: new ProviderCryptoCompare.Api(),
  gate: new ProviderGate.Api(),
  hitbtc: new ProviderHitBTC.Api(),
  htx,
  huobi: htx, // Backward compat alias (Huobi rebranded to HTX)
  kraken: new ProviderKraken.Api(),
  kucoin: new ProviderKucoin.Api(),
  mexc: new ProviderMEXC.Api(),
  paymium: new ProviderPaymium.Api(),
  poloniex: new ProviderPoloniex.Api(),
};

export type ProviderKey = keyof typeof Providers;

export function getProvider(name: ProviderKey): BaseProvider.Api {
  const provider = Object.hasOwn(Providers, name) ? Providers[name] : undefined;
  if (provider !== undefined) {
    return provider;
  }
  throw new Error(`unknown api ${name}`);
}
