import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import type { FixtureTransport } from "./fixture-transport.js";
import {
  actor,
  assertLiveRows,
  assertRaw,
  BTC_CURRENCY_QUERY,
  openPopup,
  sessionMode,
  valueLabel,
  type LifecycleHarness,
} from "./native-view.js";
import { transition, type TransitionRecord } from "./native-transition.js";
import { format } from "../../src/format/format.js";
import { parseIndicator } from "../../src/settings.js";

/*
 * Test-only native lifecycle checks over the real packaged extension. The owner rows are shown by
 * the real panel; a Coinbase BTC/USD quote is received through the installed module's PollLoop and
 * a deterministic fixture transport (no public network). The real extension disable/enable control
 * (and a screen lock when the headless Shell exposes the screen shield) then runs over that same
 * received quote. Settings, the received text and the request timeline are measured before and
 * after each transition. Panel actors are recreated on restore; the popup is opened separately.
 *
 * The disable/enable control is a positive lifecycle control, not a screen-lock proof. Waits are
 * real Shell time and are reported as such; the controlled-clock cadence proof is in GJS.
 */

interface ScreenShieldApi {
  readonly lock: (animate: boolean) => void;
  readonly deactivate: (animate: boolean) => void;
}

function isScreenShield(value: unknown): value is ScreenShieldApi {
  return (
    typeof value === "object" &&
    value !== null &&
    "lock" in value &&
    typeof value.lock === "function" &&
    "deactivate" in value &&
    typeof value.deactivate === "function"
  );
}

interface Receipt {
  readonly quoteText: string;
  readonly requests: number;
}

/** Waits for the BTC/USD value through the installed module's own request path and records it. */
async function receiveBtcQuote(
  harness: LifecycleHarness,
  fixture: FixtureTransport,
  placeholder: string,
): Promise<Receipt> {
  const { until, ensureOnline } = harness;
  ensureOnline();
  const hasBtcRequest = (): boolean =>
    fixture.requests.some((request) => request.url.includes(BTC_CURRENCY_QUERY));
  await until(
    () => hasBtcRequest() && valueLabel(0).text !== placeholder && /\d/u.test(valueLabel(0).text),
    "BTC/USD quote received through the installed module",
  );
  const cacheRoot = GLib.getenv("XDG_CACHE_HOME") ?? GLib.get_user_cache_dir();
  const checkpointPath = GLib.build_filenamev([cacheRoot, "market-quotes", "quote-state-v1.json"]);
  print(`NATIVE_CHECKPOINT_CACHE_ROOT ${cacheRoot}`);
  let ancestor = Gio.File.new_for_path("/");
  for (const component of cacheRoot.split("/").filter(Boolean)) {
    ancestor = ancestor.get_child(component);
    try {
      const info = ancestor.query_info(
        "standard::type,unix::uid,unix::mode",
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
        null,
      );
      print(
        `NATIVE_CHECKPOINT_ANCESTOR ${ancestor.get_path()} type=${info.get_file_type()} uid=${info.get_attribute_uint32("unix::uid")} mode=${info.get_attribute_uint32("unix::mode").toString(8)}`,
      );
    } catch {
      print(`NATIVE_CHECKPOINT_ANCESTOR ${ancestor.get_path()} missing-or-unreadable`);
      break;
    }
  }
  await until(() => {
    try {
      const [, bytes] = Gio.File.new_for_path(checkpointPath).load_contents(null);
      const state: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (typeof state !== "object" || state === null || !("entries" in state)) {
        return false;
      }
      const entries: unknown = state.entries;
      return (
        Array.isArray(entries) &&
        entries.some(
          (entry: unknown) =>
            typeof entry === "object" &&
            entry !== null &&
            "key" in entry &&
            entry.key === JSON.stringify(["BTC", "USD"]) &&
            "quotes" in entry &&
            Array.isArray(entry.quotes) &&
            entry.quotes.length > 0,
        )
      );
    } catch {
      return false;
    }
  }, "received BTC/USD quote is persisted in the live checkpoint");
  return {
    quoteText: valueLabel(0).text,
    requests: fixture.requests.filter((request) => request.url.includes(BTC_CURRENCY_QUERY)).length,
  };
}

/** Real screen lock, only when the headless Shell exposes the screen shield. */
async function runScreenLock(
  shield: ScreenShieldApi,
  harness: LifecycleHarness,
  fixture: FixtureTransport,
  settings: Gio.Settings,
  rows: readonly [string, string],
  quoteText: string,
): Promise<TransitionRecord> {
  try {
    return await transition({
      fixture,
      harness,
      mode: "screen-lock",
      quoteText,
      resume: () => {
        shield.deactivate(false);
        return Promise.resolve();
      },
      rows,
      settings,
      suspend: () => {
        shield.lock(false);
        return Promise.resolve();
      },
    });
  } finally {
    // Never leave the disposable Shell in the lock screen after a failed check.
    if (sessionMode() === "unlock-dialog") {
      shield.deactivate(false);
      await harness.until(() => sessionMode() !== "unlock-dialog", "best-effort screen unlock");
    }
  }
}

/**
 * Runs the native lifecycle over the exact owner rows. The quote is received first, through the
 * installed module's real request path and the deterministic fixture. A genuine screen lock runs only
 * when the headless Shell exposes the screen shield; the disable/enable control always runs.
 */
export async function checkNativeLifecycle(
  settings: Gio.Settings,
  harness: LifecycleHarness,
  rows: readonly [string, string],
  fixture: FixtureTransport,
): Promise<void> {
  const { count, wait, toggle, isExtensionState } = harness;
  const placeholder = format(undefined, parseIndicator(rows[0]));
  settings.set_strv("indicators", [...rows]);
  await count(2);
  await assertLiveRows(harness, rows, "Native owner labels and exact options");
  assertRaw(settings, rows, "Owner rows changed before native lifecycle");
  const receipt = await receiveBtcQuote(harness, fixture, placeholder);
  await openPopup(0, wait);
  await openPopup(1, wait);
  assertRaw(settings, rows, "Popup changed the raw settings");
  assert(actor(0) !== undefined && actor(1) !== undefined, "Popup lost an indicator actor");

  const transitions: TransitionRecord[] = [];
  const shield: unknown = Main.screenShield;
  let screenLock = "unavailable";
  if (isScreenShield(shield)) {
    screenLock = "ran";
    transitions.push(
      await runScreenLock(shield, harness, fixture, settings, rows, receipt.quoteText),
    );
  }
  transitions.push(
    await transition({
      fixture,
      harness,
      mode: "disable-enable-control",
      quoteText: receipt.quoteText,
      resume: () => toggle(true),
      rows,
      settings,
      suspend: () => toggle(false),
    }),
  );
  assert(isExtensionState("active"), "Extension not active after native lifecycle");

  print(
    `MARKET_QUOTES_NATIVE_LIFECYCLE_OK ${JSON.stringify({
      controlDisableEnable: "positive lifecycle control, not a lock/unlock proof",
      quote: {
        btcRequestsBeforeTransitions: receipt.requests,
        pair: "BTC/USD",
        receivedText: receipt.quoteText,
      },
      screenLock,
      screenShieldAvailable: screenLock === "ran",
      transitions,
    })}`,
  );
}
