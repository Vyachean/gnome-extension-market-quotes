import type Gio from "gi://Gio";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import type { LiveIndicator } from "./indicator-access.js";
import { parseIndicator } from "../../src/settings.js";
import { editedRow } from "./owner-rows.js";

/** Helpers owned by shell-smoke.ts; injected so this module does not duplicate the Shell harness. */
export interface CadenceHarness {
  readonly count: (expected: number) => Promise<void>;
  readonly until: (predicate: () => boolean, description: string) => Promise<void>;
  readonly hasLabel: (index: number, prefix: string) => boolean;
  readonly live: (index: number) => LiveIndicator;
}

const PREFIX = "market-quotes-indicator-";

function actor(index: number): unknown {
  return Main.panel.statusArea[`${PREFIX}${index}`];
}

/** Live settings edits must reuse the same panel actors; a recreated actor is a regression. */
function assertSameActors(first: unknown, second: unknown): void {
  assert(actor(0) === first && actor(1) === second, "Indicator actor recreated on cadence edit");
  assert(actor(0) instanceof St.Widget, "Owner BTC/USD actor unavailable");
}

/**
 * Owner cadence rows exported by the GTK preferences smoke (BTC/USD 1 h, USD/GEL 6 h) are loaded
 * into the packed extension unchanged. Live GSettings edits derive from those parsed rows and must
 * change only the edited row's active options, without disable or re-enable.
 */
export async function checkOwnerCadence(
  settings: Gio.Settings,
  harness: CadenceHarness,
  rows: readonly [string, string],
): Promise<void> {
  const { count, until, hasLabel, live } = harness;
  const [btcRaw, usdRaw] = rows;
  const btc = parseIndicator(btcRaw);
  const usd = parseIndicator(usdRaw);
  settings.set_strv("indicators", [btcRaw, usdRaw]);
  await count(2);
  await until(() => hasLabel(0, "BTC/USD") && hasLabel(1, "USD/GEL"), "owner labels");
  const btcActor = actor(0);
  const usdActor = actor(1);
  await until(
    () =>
      live(0).options.update_interval === btc.update_interval &&
      live(1).options.update_interval === usd.update_interval,
    "owner live cadence",
  );
  assert(
    btc.update_interval === 3600 && usd.update_interval === 21_600,
    "Owner rows are not the 1 h and 6 h configuration",
  );
  print(`MARKET_QUOTES_OWNER_SHELL_RECEIVED_3600 ${btcRaw}`);
  print(`MARKET_QUOTES_OWNER_SHELL_RECEIVED_21600 ${usdRaw}`);
  settings.set_strv("indicators", [
    editedRow(btcRaw, (options) => {
      options.update_interval = 7200;
    }),
    usdRaw,
  ]);
  await until(() => live(0).options.update_interval === 7200, "BTC live cadence edit");
  assert(live(1).options.update_interval === 21_600, "Unaffected USD/GEL cadence changed");
  assertSameActors(btcActor, usdActor);
  settings.set_strv("indicators", [
    editedRow(btcRaw, (options) => {
      delete options.update_interval;
    }),
    usdRaw,
  ]);
  await until(() => live(0).options.update_interval === undefined, "BTC reset");
  assert(live(1).options.update_interval === 21_600, "BTC reset changed USD/GEL");
  assertSameActors(btcActor, usdActor);
  settings.set_strv("indicators", [btcRaw, usdRaw]);
  await until(() => live(0).options.update_interval === 3600, "BTC restored cadence");
  assert(live(1).options.update_interval === 21_600, "Restored BTC changed USD/GEL");
  assertSameActors(btcActor, usdActor);
}
