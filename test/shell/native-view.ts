import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { assert } from "./assert.js";
import type { FixtureTransport } from "./fixture-transport.js";
import type { LiveIndicator } from "./indicator-access.js";
import { parseIndicator, type IndicatorOptions } from "../../src/settings.js";

/* Shell-side views shared by the native lifecycle checks; no production API is added here. */

export const PREFIX = "market-quotes-indicator-";
export const IMMEDIATE_WINDOW_MS = 1000;
export const BTC_CURRENCY_QUERY = "currency=BTC";

/** Helpers owned by shell-smoke.ts; injected so this module does not duplicate the Shell harness. */
export interface LifecycleHarness {
  readonly count: (expected: number) => Promise<void>;
  readonly until: (predicate: () => boolean, description: string) => Promise<void>;
  readonly hasLabel: (index: number, prefix: string) => boolean;
  readonly live: (index: number) => LiveIndicator;
  readonly wait: (milliseconds: number) => Promise<void>;
  readonly toggle: (enabled: boolean) => Promise<void>;
  readonly isExtensionState: (name: "active" | "inactive") => boolean;
  /** Emits the monitor's own network-changed signal when it reports offline (test container). */
  readonly ensureOnline: () => void;
}

export function actor(index: number): unknown {
  return Main.panel.statusArea[`${PREFIX}${index}`];
}

export function monotonicMs(): number {
  return GLib.get_monotonic_time() / 1000;
}

/** The value label of one panel indicator (not the status glyph label). */
export function valueLabel(index: number): St.Label {
  const button: unknown = actor(index);
  assert(button instanceof St.Widget, `Indicator ${index} panel button unavailable`);
  const layout = button.get_first_child();
  assert(layout instanceof St.BoxLayout, `Indicator ${index} layout unavailable`);
  const label = layout
    .get_children()
    .find(
      (child) => child instanceof St.Label && child.has_style_class_name("market-quotes-indicator"),
    );
  assert(label instanceof St.Label, `Indicator ${index} value label unavailable`);
  return label;
}

/** Key-order-insensitive form; JSON omits undefined properties, so an equal option set compares equal. */
export function canonical(options: IndicatorOptions): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(options).toSorted(([left], [right]) => left.localeCompare(right)),
    ),
  );
}

export function assertRaw(
  settings: Gio.Settings,
  rows: readonly [string, string],
  message: string,
): void {
  const current = settings.get_strv("indicators");
  assert(current.length === 2 && current[0] === rows[0] && current[1] === rows[1], message);
}

export async function assertLiveRows(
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
export async function openPopup(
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

export function btcRequestsSince(fixture: FixtureTransport, since: number): number {
  return fixture.requests.filter(
    (request) => request.url.includes(BTC_CURRENCY_QUERY) && request.monotonicMs >= since,
  ).length;
}

export function sessionMode(): string | undefined {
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
