import type Gio from "gi://Gio";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { assert } from "./assert.js";
import type { LiveIndicator } from "./indicator-access.js";
import { parseIndicator, type IndicatorOptions } from "../../src/settings.js";

/*
 * Test-only native lifecycle checks over the real packaged extension: the exact owner rows are
 * shown by the real panel and popups, then the real session path (screen lock/unlock when the
 * headless Shell exposes the screen shield) or the real extension disable/enable control is
 * observed. Settings and actors are compared before and after. No production API is added, and
 * no Refresh action is clicked, so no refresh request is made from this module.
 *
 * Not observable in-Shell: network requests and GLib timer counts. ApiService/PollLoop live in the
 * extension module, and a test-side import of src/timeouts.js is a separate instance. Request
 * timing comes from the separate controlled GJS runs in run.sh; this module reports only what the
 * native Shell shows.
 */

const PREFIX = "market-quotes-indicator-";

/** Helpers owned by shell-smoke.ts; injected so this module does not duplicate the Shell harness. */
export interface LifecycleHarness {
  readonly count: (expected: number) => Promise<void>;
  readonly until: (predicate: () => boolean, description: string) => Promise<void>;
  readonly hasLabel: (index: number, prefix: string) => boolean;
  readonly live: (index: number) => LiveIndicator;
  readonly wait: (milliseconds: number) => Promise<void>;
  readonly toggle: (enabled: boolean) => Promise<void>;
  readonly isExtensionState: (name: "active" | "inactive") => boolean;
}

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

function actor(index: number): unknown {
  return Main.panel.statusArea[`${PREFIX}${index}`];
}

function sessionMode(): string | undefined {
  const session: unknown = Main.sessionMode;
  if (
    typeof session !== "object" ||
    session === null ||
    !("currentMode" in session) ||
    typeof session.currentMode !== "string"
  ) {
    return undefined;
  }
  return session.currentMode;
}

/** Key-order-insensitive form; JSON omits undefined properties, so an equal option set compares equal. */
function canonical(options: IndicatorOptions): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(options).toSorted(([left], [right]) => left.localeCompare(right)),
    ),
  );
}

function assertRaw(settings: Gio.Settings, rows: readonly [string, string], message: string): void {
  const current = settings.get_strv("indicators");
  assert(current.length === 2 && current[0] === rows[0] && current[1] === rows[1], message);
}

async function assertLiveRows(
  harness: LifecycleHarness,
  rows: readonly [string, string],
  message: string,
): Promise<void> {
  const { until, hasLabel, live } = harness;
  await until(
    () =>
      hasLabel(0, "BTC/USD") &&
      hasLabel(1, "USD/GEL") &&
      canonical(live(0).options) === canonical(parseIndicator(rows[0])) &&
      canonical(live(1).options) === canonical(parseIndicator(rows[1])),
    message,
  );
}

/** Opens and closes the real native popup of one indicator; no menu item is activated. */
async function openPopup(
  index: number,
  wait: (milliseconds: number) => Promise<void>,
): Promise<void> {
  const button: unknown = actor(index);
  assert(button instanceof St.Widget && "menu" in button, `Indicator ${index} menu unavailable`);
  const menu: unknown = button.menu;
  assert(menu instanceof PopupMenu.PopupMenu, `Indicator ${index} uses a non-native popup`);
  menu.open();
  await wait(200);
  assert(menu.isOpen, `Native popup ${index} did not open`);
  menu.close();
  await wait(200);
  assert(!menu.isOpen, `Native popup ${index} did not close`);
}

/**
 * One real Shell transition: suspend (lock or disable), require the extension to be inactive with no
 * indicator actors, then resume and require the exact rows to come back in recreated actors.
 */
async function transition(
  mode: string,
  harness: LifecycleHarness,
  settings: Gio.Settings,
  rows: readonly [string, string],
  suspend: () => Promise<void>,
  resume: () => Promise<void>,
): Promise<void> {
  const { count, until, wait, isExtensionState } = harness;
  const before = [actor(0), actor(1)];
  await suspend();
  await until(() => isExtensionState("inactive"), `${mode} deactivates the extension`);
  await count(0);
  assertRaw(settings, rows, `${mode} changed the raw settings while inactive`);
  await resume();
  await until(() => isExtensionState("active"), `${mode} reactivates the extension`);
  await count(2);
  await assertLiveRows(harness, rows, `${mode} restored owner options`);
  assert(actor(0) !== before[0] && actor(1) !== before[1], `${mode} did not recreate panel actors`);
  assertRaw(settings, rows, `${mode} changed the raw settings after resume`);
  await openPopup(0, wait);
  await openPopup(1, wait);
  assertRaw(settings, rows, `${mode} changed the raw settings after popups`);
}

/**
 * Runs the native lifecycle over the exact owner rows. A genuine screen lock runs only when the
 * headless Shell exposes the screen shield; a disable/enable control always runs and is a positive
 * lifecycle control, not a lock/unlock proof.
 */
export async function checkNativeLifecycle(
  settings: Gio.Settings,
  harness: LifecycleHarness,
  rows: readonly [string, string],
): Promise<void> {
  const { count, wait, toggle, isExtensionState } = harness;
  settings.set_strv("indicators", [...rows]);
  await count(2);
  await assertLiveRows(harness, rows, "Native owner labels and exact options");
  assertRaw(settings, rows, "Owner rows changed before native lifecycle");
  await openPopup(0, wait);
  await openPopup(1, wait);
  assertRaw(settings, rows, "Popup changed the raw settings");
  assert(actor(0) !== undefined && actor(1) !== undefined, "Popup lost an indicator actor");

  const shield: unknown = Main.screenShield;
  let screenLock = "unavailable";
  if (isScreenShield(shield)) {
    screenLock = "ran";
    try {
      await transition(
        "screen-lock",
        harness,
        settings,
        rows,
        () => {
          shield.lock(false);
          return Promise.resolve();
        },
        () => {
          shield.deactivate(false);
          return Promise.resolve();
        },
      );
    } finally {
      // Never leave the disposable Shell in the lock screen after a failed check.
      if (sessionMode() === "unlock-dialog") {
        shield.deactivate(false);
        await harness.until(() => sessionMode() !== "unlock-dialog", "best-effort screen unlock");
      }
    }
  }

  await transition(
    "disable-enable-control",
    harness,
    settings,
    rows,
    () => toggle(false),
    () => toggle(true),
  );
  assert(isExtensionState("active"), "Extension not active after native lifecycle");

  print(
    `MARKET_QUOTES_NATIVE_LIFECYCLE_OK ${JSON.stringify({
      controlDisableEnable: "positive lifecycle control, not a lock/unlock proof",
      screenLock,
      screenShieldAvailable: screenLock === "ran",
    })}`,
  );
}
