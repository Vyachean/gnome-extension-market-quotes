import type * as BaseProvider from "./base-provider.js";

export * as BaseProvider from "./base-provider.js";

import * as ProviderBinance from "./provider-binance.js";
import * as ProviderBitfinex from "./provider-bitfinex.js";
import * as ProviderBitPay from "./provider-bit-pay.js";
import * as ProviderBitso from "./provider-bitso.js";
import * as ProviderBitstamp from "./provider-bitstamp.js";
import * as ProviderBuda from "./provider-buda.js";
import * as ProviderBTCMarkets from "./provider-btc-markets.js";
import * as ProviderCexio from "./provider-cexio.js";
import * as ProviderCoinbase from "./provider-coinbase.js";
import * as ProviderCoinGecko from "./provider-coin-gecko.js";
import * as ProviderFrankfurter from "./provider-frankfurter.js";
import * as ProviderGate from "./provider-gate.js";
import * as ProviderHitBTC from "./provider-hit-btc.js";
import * as ProviderHTX from "./provider-htx.js";
import * as ProviderKraken from "./provider-kraken.js";
import * as ProviderKucoin from "./provider-kucoin.js";
import * as ProviderMEXC from "./provider-mexc.js";
import * as ProviderPaymium from "./provider-paymium.js";
import * as ProviderPoloniex from "./provider-poloniex.js";

import { RetiredProviders } from "./retired-providers.js";

const htx = ProviderHTX.provider;

export const Providers: Record<string, BaseProvider.Api> = {
  binance: ProviderBinance.provider,
  binanceFutures: RetiredProviders.binanceFutures,
  bit2c: RetiredProviders.bit2c,
  bitfinex: ProviderBitfinex.provider,
  bitmex: RetiredProviders.bitmex,
  bitpay: ProviderBitPay.provider,
  bitso: ProviderBitso.provider,
  bitstamp: ProviderBitstamp.provider,
  btcmarkets: ProviderBTCMarkets.provider,
  buda: ProviderBuda.provider,
  bybit: RetiredProviders.bybit,
  bybitPerpetual: RetiredProviders.bybitPerpetual,
  cexio: ProviderCexio.provider,
  coinbase: ProviderCoinbase.provider,
  coingecko: ProviderCoinGecko.provider,
  cryptocompare: RetiredProviders.cryptocompare,
  frankfurter: ProviderFrankfurter.provider,
  gate: ProviderGate.provider,
  hitbtc: ProviderHitBTC.provider,
  htx,
  // Backward compatibility for the old provider key.
  huobi: htx,
  kraken: ProviderKraken.provider,
  kucoin: ProviderKucoin.provider,
  mexc: ProviderMEXC.provider,
  paymium: ProviderPaymium.provider,
  poloniex: ProviderPoloniex.provider,
};

export type ProviderKey = keyof typeof Providers;

export function getProvider(name: ProviderKey): BaseProvider.Api {
  const provider = Object.hasOwn(Providers, name) ? Providers[name] : undefined;
  if (provider !== undefined) {
    return provider;
  }
  throw new Error(`unknown api ${name}`);
}
