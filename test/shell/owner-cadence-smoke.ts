import type Gio from "gi://Gio";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import type { LiveIndicator } from "./indicator-access.js";

/** Helpers owned by shell-smoke.ts; injected so this module does not duplicate the Shell harness. */
export interface CadenceHarness {
  readonly count: (expected: number) => Promise<void>;
  readonly until: (predicate: () => boolean, description: string) => Promise<void>;
  readonly hasLabel: (index: number, prefix: string) => boolean;
  readonly live: (index: number) => LiveIndicator;
}

const PREFIX = "market-quotes-indicator-";

function cadenceConfig(base: string, quote: string, updateInterval?: number): string {
  return JSON.stringify({
    api: "coinbase",
    base,
    format: "{b}/{q} {v}",
    quote,
    update_interval: updateInterval,
  });
}

function btcUsd(interval?: number): string {
  return cadenceConfig("BTC", "USD", interval);
}

function usdGel(interval?: number): string {
  return cadenceConfig("USD", "GEL", interval);
}

function actor(index: number): unknown {
  return Main.panel.statusArea[`${PREFIX}${index}`];
}

/** Live settings edits must reuse the same panel actors; a recreated actor is a regression. */
function assertSameActors(first: unknown, second: unknown): void {
  assert(actor(0) === first && actor(1) === second, "Indicator actor recreated on cadence edit");
  assert(actor(0) instanceof St.Widget, "Owner BTC/USD actor unavailable");
}

/**
 * Owner cadence configuration (BTC/USD 1 h, USD/GEL 6 h) loaded into the packed extension. Live
 * GSettings edits must change only the edited row's active options, without disable or re-enable.
 */
export async function checkOwnerCadence(
  settings: Gio.Settings,
  harness: CadenceHarness,
): Promise<void> {
  const { count, until, hasLabel, live } = harness;
  settings.set_strv("indicators", [btcUsd(3600), usdGel(21_600)]);
  await count(2);
  await until(() => hasLabel(0, "BTC/USD") && hasLabel(1, "USD/GEL"), "owner labels");
  const btcActor = actor(0);
  const usdActor = actor(1);
  await until(
    () => live(0).options.update_interval === 3600 && live(1).options.update_interval === 21_600,
    "owner live cadence",
  );
  settings.set_strv("indicators", [btcUsd(7200), usdGel(21_600)]);
  await until(() => live(0).options.update_interval === 7200, "BTC live cadence edit");
  assert(live(1).options.update_interval === 21_600, "Unaffected USD/GEL cadence changed");
  assertSameActors(btcActor, usdActor);
  settings.set_strv("indicators", [btcUsd(), usdGel(21_600)]);
  await until(() => live(0).options.update_interval === undefined, "BTC reset");
  assert(live(1).options.update_interval === 21_600, "BTC reset changed USD/GEL");
  assertSameActors(btcActor, usdActor);
  settings.set_strv("indicators", [btcUsd(3600), usdGel(21_600)]);
  await until(() => live(0).options.update_interval === 3600, "BTC restored cadence");
  assert(live(1).options.update_interval === 21_600, "Restored BTC changed USD/GEL");
  assertSameActors(btcActor, usdActor);
}
